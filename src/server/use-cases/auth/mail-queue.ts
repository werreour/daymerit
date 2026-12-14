import {
  type MailJob,
  activeMailApproval,
  claimMailJob,
  settleMailJob,
  insertMailJob,
  cancelMailJob,
  markDispatched,
  recordApprovedChange,
  pendingMailJobs,
} from '../../models/mail.js';
import { isCurrentGeneration } from '../../models/preview.js';
import { z } from 'zod';
import { fail, failCode } from '../../../shared/errors.js';
import { publicOrigin } from '../../../shared/config.js';
import { mailSecret } from '../../core/passwords.js';
import { allowPreviewEmail, queueGeneration } from '../../core/preview.js';
import type { Env } from '../../core/types.js';
import { accountExists } from '../../models/users.js';
import { deliver, findAccountEmailByUserId, findEmailAccount } from './email-challenges.js';
import { sendIdentityMessage } from './mail.js';

const envelope = z.object({ id: z.string().uuid(), generation: z.string() });

async function deliverJob(env: Env, job: MailJob) {
  const { email, kind, language, user_id: owner, id } = job;
  if (!allowPreviewEmail(env, email)) {
    return;
  }
  const request = new Request(publicOrigin(env.PUBLIC_URL));
  if (kind === 'deleted' || kind === 'removed' || kind === 'changed') {
    await sendIdentityMessage(request, env, job, kind);
    return;
  }
  if (kind === 'approve_change' || kind === 'approve_removal') {
    const active = await activeMailApproval(env, id);
    if (
      active &&
      active.email === email &&
      active.user_id === owner &&
      active.target === job.source_email
    ) {
      await sendIdentityMessage(request, env, job, kind, await mailSecret(env, id, 'approval'));
    }
    return;
  }
  const credentials = {
    visit_digest: job.visit_digest,
    token: await mailSecret(env, id, 'link'),
    created_at: job.created_at,
    source_email: job.source_email,
  };
  const existing = await findEmailAccount(env, email);
  if (kind === 'attach' || kind === 'change_email') {
    if (!owner || existing) {
      return;
    }
    const validOwner = await accountExists(env, owner);
    const current = await findAccountEmailByUserId(env, owner);
    if (
      !validOwner ||
      (kind === 'attach' ? current : !current?.verified_at || current.email !== job.source_email)
    ) {
      return;
    }
    await deliver(request, env, email, kind, language, owner, credentials);
    return;
  }
  if (existing) {
    const valid = await accountExists(env, existing.user_id);
    if (valid && (kind === 'reset' || !existing.verified_at)) {
      await deliver(
        request,
        env,
        email,
        kind === 'reset' ? 'reset' : 'verify',
        language,
        existing.user_id,
        credentials,
      );
    }
  } else if (kind === 'register') {
    await deliver(request, env, email, kind, language, null, credentials);
  }
}

export async function consumeMail(env: Env, body: unknown): Promise<void> {
  const { id, generation } = envelope.parse(body);
  const current = await isCurrentGeneration(env, generation);
  if (!current) {
    return;
  }
  const job = await claimMailJob(env, id, generation);
  if (!job) {
    return;
  }
  try {
    await deliverJob(env, job);
  } catch {
    const outcome = await settleMailJob(env, job, true);
    if (outcome === 'deferred') {
      console.warn('Account notification delivery deferred', { attempt: job.attempts });
      return;
    }
    throw Error('Account message delivery failed.');
  }
  await settleMailJob(env, job, false);
}

async function dispatch(env: Env, id: string) {
  const payload = { id, generation: queueGeneration(env) };
  // The local HTTP harness has an in-memory mailbox and no queue service.
  if (!env.MAIL_QUEUE && !env.DEPLOY_ENV) {
    await consumeMail(env, payload);
    return;
  }
  if (!env.MAIL_QUEUE) {
    fail('Email delivery is not configured.', 503);
  }
  await env.MAIL_QUEUE.send(payload);
}

export async function queueMail(
  env: Env,
  input: Pick<MailJob, 'kind' | 'email' | 'language'> &
    Partial<Pick<MailJob, 'id' | 'source_email' | 'user_id' | 'visit_digest'>>,
) {
  const id = await insertMailJob(env, input);
  try {
    await dispatch(env, id);
  } catch {
    await cancelMailJob(env, id);
    failCode('MAIL_SEND_FAILED', 503);
  }
}

export async function enqueueApprovedChange(
  env: Env,
  change: Parameters<typeof recordApprovedChange>[1],
) {
  const id = await recordApprovedChange(env, change);
  if (!id) {
    failCode('APPROVAL_EXPIRED', 410);
  }
  await dispatchNotice(env, id);
}

export async function dispatchNotice(env: Env, id: string) {
  try {
    await dispatch(env, id);
    await markDispatched(env, id);
  } catch {
    // The account mutation already committed. The outbox will be swept by cron.
    console.error('Account notification handoff deferred');
  }
}

export async function recoverMail(env: Env) {
  const jobs = await pendingMailJobs(env);
  for (const job of jobs) {
    await dispatchNotice(env, job.id);
  }
}
