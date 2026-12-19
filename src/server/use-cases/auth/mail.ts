import { allowPreviewEmail } from '../../core/preview.js';
import { mailSender } from '../../../shared/mail-sender.js';
import { z } from 'zod';
import { failCode } from '../../../shared/errors.js';
import { mailSecret } from '../../core/passwords.js';
import { hash } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { saveLocalEmailPreview } from '../../models/email-preview.js';
import type { MailJob } from '../../models/mail.js';
import { identityCopy } from './identity-copy.js';
import { emailCopy, type EmailCopyKind } from './email-copy.js';

interface AccountMessage {
  from: { name: string; email: string };
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function localMail(request: Request, env: Env): boolean {
  return (
    env.EMAIL_PREVIEW === 'true' &&
    ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname)
  );
}

export async function sendAccountEmail(
  request: Request,
  env: Env,
  to: string,
  language: string,
  link: string,
  kind: EmailCopyKind,
): Promise<void> {
  const copy = emailCopy(language, kind);
  const text = `${copy.intro}\n\n${link}\n\n${copy.footer}`;

  await sendMessage(
    request,
    env,
    to,
    copy.subject,
    text,
    `<p>${copy.intro}</p><p><a href="${link}">${copy.subject}</a></p><p>${copy.footer}</p>`,
  );
}

export async function sendIdentityMessage(
  request: Request,
  env: Env,
  job: Pick<MailJob, 'language' | 'source_email' | 'email' | 'id'>,
  kind: 'approve_change' | 'approve_removal' | 'changed' | 'removed' | 'deleted',
  code?: string,
) {
  const copy = identityCopy(job.language, kind);
  const target = job.source_email ? `\n${job.source_email}` : '';
  const link =
    kind === 'approve_change'
      ? new URL(`/#change=${job.id}.${await mailSecret(env, job.id, 'change')}`, request.url).href
      : null;
  const text = code ? [copy + target, link, code].filter(Boolean).join('\n\n') : copy;
  const escaped = text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br>');
  const subject = code ? identityCopy(job.language, 'approval_subject') : copy;
  const html = link
    ? escaped.replace(link, `<a href="${link}">${identityCopy(job.language, 'approve')}</a>`)
    : escaped;
  await sendMessage(request, env, job.email, subject, text, `<p>${html}</p>`, job.id);
}

async function sendMessage(
  request: Request,
  env: Env,
  to: string,
  subject: string,
  text: string,
  html: string,
  id?: string,
) {
  if (localMail(request, env)) {
    await saveLocalEmailPreview(env, {
      id: crypto.randomUUID(),
      recipient: to,
      subject,
      text,
      createdAt: Date.now(),
    });
    return;
  }
  const from = mailSender(env.EMAIL_FROM ?? '');
  if (!env.RESEND_API_KEY || !from) {
    failCode('MAIL_UNAVAILABLE', 503);
  }
  const message: AccountMessage = {
    from,
    to,
    subject,
    text,
    html,
  };
  try {
    await sendWithResend(env.RESEND_API_KEY, message, env.resendFetch ?? fetch, id);
  } catch {
    failCode('MAIL_SEND_FAILED', 503);
  }
}

async function sendWithResend(
  apiKey: string,
  message: AccountMessage,
  fetcher: typeof fetch,
  id?: string,
) {
  const key = await hash(
    JSON.stringify([message.from.email, message.to, message.subject, message.text, id]),
  );
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `account-${key}`,
    },
    body: JSON.stringify({ ...message, from: `${message.from.name} <${message.from.email}>` }),
    signal: AbortSignal.timeout(10_000),
    redirect: 'manual',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Email provider rejected the request.');
  }
  z.object({ id: z.string().uuid() }).parse(await response.json());
}

// Deletion has already committed. Never write the recipient to the outbox or preview.
export async function confirmAccountDeletion(
  request: Request,
  env: Env,
  recipient: { email: string; language: string } | undefined,
) {
  if (!recipient || localMail(request, env) || !allowPreviewEmail(env, recipient.email)) {
    return;
  }
  try {
    await sendIdentityMessage(
      request,
      env,
      { ...recipient, id: crypto.randomUUID(), source_email: null },
      'deleted',
    );
  } catch {
    console.warn('Account deletion confirmation failed');
  }
}
