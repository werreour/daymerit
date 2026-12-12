import { z } from 'zod';
import { failCode, fail } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { saveLocalEmailPreview } from '../../models/email-preview.js';
import type { MailJob } from '../../models/mail.js';
import { identityCopy } from './identity-copy.js';
import { emailCopy, type EmailCopyKind } from './email-copy.js';

type AccountMessage = Parameters<NonNullable<Env['EMAIL']>['send']>[0];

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
  kind: boolean | EmailCopyKind,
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
  job: MailJob,
  kind: 'approve_change' | 'approve_removal' | 'changed' | 'removed' | 'deleted',
  code?: string,
) {
  const copy = identityCopy(job.language, kind);
  const target = job.source_email ? `\n${job.source_email}` : '';
  const text = code ? `${copy}${target}\n\n${code}` : copy;
  const escaped = text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br>');
  const subject = code ? identityCopy(job.language, 'approval_subject') : copy;
  await sendMessage(request, env, job.email, subject, text, `<p>${escaped}</p>`, job.id);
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
      createdAt: timestamp(),
    });
    return;
  }
  if (!env.RESEND_API_KEY && !env.EMAIL) {
    fail('Email delivery is not configured.', 503);
  }
  const message: AccountMessage = {
    from: configuredSender(env),
    to,
    subject,
    text,
    html,
  };
  try {
    if (env.RESEND_API_KEY) {
      await sendWithResend(env.RESEND_API_KEY, message, id);
    } else if (env.EMAIL) {
      await env.EMAIL.send(message);
    }
  } catch {
    failCode('MAIL_SEND_FAILED', 503);
  }
}

function configuredSender(env: Env) {
  const sender = env.EMAIL_FROM || 'Daymerit <noreply@automation.daymerit.io>';
  const named = sender.match(/^([^<>]+)<([^<>]+)>$/);
  const from = {
    name: named?.[1]?.trim() || 'Daymerit',
    email: named?.[2]?.trim() || sender.trim(),
  };
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from.email)) {
    fail('Email delivery is not configured.', 503);
  }
  return from;
}

async function sendWithResend(apiKey: string, message: AccountMessage, id?: string) {
  const key = await hash(
    JSON.stringify([message.from.email, message.to, message.subject, message.text, id]),
  );
  const response = await fetch('https://api.resend.com/emails', {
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
