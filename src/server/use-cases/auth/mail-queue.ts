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
import { failCode } from '../../../shared/errors.js';
import { publicOrigin } from '../../../shared/config.js';
import { mailSecret } from '../../core/passwords.js';
import { allowPreviewEmail, queueGeneration } from '../../core/preview.js';
import type { Env } from '../../core/types.js';
import { accountExists } from '../../models/users.js';
import { deliver, findAccountEmailByUserId, findEmailAccount } from './email-challenges.js';
import { sendIdentityMessage } from './mail.js';

const envelope = z.object({ id: z.string().uuid(), generation: z.string() });

async function deliverNotice(request: Request, env: Env, job: MailJob) {
  const { kind, user_id: owner, email, id } = job;
  if (kind === 'removed' || kind === 'changed') {
    if (!owner) {
      return;
    }
    const active = await accountExists(env, owner);
    if (!active) {
      return;
    }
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
}

type ChallengeKind = Extract<MailJob['kind'], 'attach' | 'change_email' | 'reset' | 'register'>;
async function challengePurpose(env: Env, job: MailJob, kind: ChallengeKind) {
  const { user_id: owner, email } = job;
  const existing = await findEmailAccount(env, email);
  if (kind === 'attach' || kind === 'change_email') {
    if (!owner || existing) {
      return;
    }
    const validOwner = await accountExists(env, owner);
    if (!validOwner) {
      return;
    }
    const current = await findAccountEmailByUserId(env, owner);
    if (kind === 'attach') {
      return current ? undefined : kind;
    }
    return current?.verified_at && current.email === job.source_email ? kind : undefined;
  }
  if (!existing) {
    return !owner && kind === 'register' ? kind : undefined;
  }
  if (existing.user_id !== owner) {
    return;
  }
  const valid = await accountExists(env, existing.user_id);
  if (!valid) {
    return;
  }
  if (kind === 'reset') {
    return kind;
  }
  return existing.verified_at ? undefined : 'verify';
}

async function deliverJob(env: Env, job: MailJob) {
  const { email, kind, language, user_id: owner, id } = job;
  if (!allowPreviewEmail(env, email) || kind === 'deleted') {
    return;
  }
  const request = new Request(publicOrigin(env.PUBLIC_URL));
  if (
    kind === 'removed' ||
    kind === 'changed' ||
    kind === 'approve_change' ||
    kind === 'approve_removal'
  ) {
    return deliverNotice(request, env, job);
  }
  const purpose = await challengePurpose(env, job, kind);
  if (!purpose) {
    return;
  }
  const credentials = {
    id,
    attempt: job.attempts,
    visit_digest: job.visit_digest,
    token: await mailSecret(env, id, 'link'),
    created_at: job.created_at,
    source_email: job.source_email,
  };
  await deliver(request, env, email, purpose, language, owner, credentials);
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
    failCode('MAIL_UNAVAILABLE', 503);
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
