import { emailCopy } from './email-copy.js';
import { fail, timestamp } from './http.js';
import type { Env } from './types.js';
import { z } from 'zod';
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
  reset: boolean,
): Promise<void> {
  const copy = emailCopy(language, reset);
  const text = copy.intro + '\n\n' + link + '\n\n' + copy.footer;
  if (localMail(request, env)) {
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO local_email_preview(id,recipient,subject,text,created_at) VALUES(?,?,?,?,?)',
      ).bind(crypto.randomUUID(), to, copy.subject, text, timestamp()),
      env.DB.prepare(
        'DELETE FROM local_email_preview WHERE id NOT IN(SELECT id FROM local_email_preview ORDER BY created_at DESC,rowid DESC LIMIT 20)',
      ),
    ]);
    return;
  }
  if (!env.RESEND_API_KEY && !env.EMAIL) fail('Email delivery is not configured.', 503);
  const sender = env.EMAIL_FROM || 'Daymerit <noreply@automation.daymerit.io>';
  const named = sender.match(/^([^<>]+)<([^<>]+)>$/);
  const from = {
    name: named?.[1]?.trim() || 'Daymerit',
    email: named?.[2]?.trim() || sender.trim(),
  };
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from.email))
    fail('Email delivery is not configured.', 503);
  try {
    const message = {
      from,
      to,
      subject: copy.subject,
      text,
      html:
        '<p>' +
        copy.intro +
        '</p><p><a href="' +
        link +
        '">' +
        copy.subject +
        '</a></p><p>' +
        copy.footer +
        '</p>',
    };
    if (env.RESEND_API_KEY) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify([from.email, to, copy.subject, text])),
      );
      const key = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + env.RESEND_API_KEY,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'account-' + key,
        },
        body: JSON.stringify({ ...message, from: from.name + ' <' + from.email + '>' }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'manual',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Email provider rejected the request.');
      }
      z.object({ id: z.string().uuid() }).parse(await response.json());
    } else if (env.EMAIL) {
      await env.EMAIL.send(message);
    }
  } catch {
    fail('Could not send email. Please try again.', 503);
  }
}
