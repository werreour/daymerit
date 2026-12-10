import { z } from 'zod';
import { fail } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { saveLocalEmailPreview } from '../../models/email-preview.js';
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
  if (localMail(request, env)) {
    await saveLocalEmailPreview(env, {
      id: crypto.randomUUID(),
      recipient: to,
      subject: copy.subject,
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
    subject: copy.subject,
    text,
    html: `<p>${copy.intro}</p><p><a href="${link}">${copy.subject}</a></p><p>${copy.footer}</p>`,
  };
  try {
    if (env.RESEND_API_KEY) {
      await sendWithResend(env.RESEND_API_KEY, message);
    } else if (env.EMAIL) {
      await env.EMAIL.send(message);
    }
  } catch {
    fail('Could not send email. Please try again.', 503);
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

async function sendWithResend(apiKey: string, message: AccountMessage) {
  const key = await hash(
    JSON.stringify([message.from.email, message.to, message.subject, message.text]),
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
