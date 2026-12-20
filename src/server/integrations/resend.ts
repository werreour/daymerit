import { z } from 'zod';
import { hash } from '../core/crypto.js';
import { providerRequest, discardBody, readJson } from './http.js';

interface AccountMessage {
  from: { name: string; email: string };
  to: string;
  subject: string;
  text: string;
  html: string;
}

export async function sendWithResend(
  apiKey: string,
  message: AccountMessage,
  fetcher: typeof fetch,
  id?: string,
) {
  const key = await hash(
    JSON.stringify([message.from.email, message.to, message.subject, message.text, id]),
  );
  const response = await providerRequest(fetcher, 'https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `account-${key}`,
    },
    body: JSON.stringify({ ...message, from: `${message.from.name} <${message.from.email}>` }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await discardBody(response);
    throw new Error('Email provider rejected the request.');
  }
  z.object({ id: z.string().uuid() }).parse(
    await readJson(response, 16384, () => Error('Invalid provider response.')),
  );
}
