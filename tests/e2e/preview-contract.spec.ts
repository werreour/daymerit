import { INFO } from './support/origins.js';
import { expect, test } from '@playwright/test';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import { z } from 'zod';

test('preview adapter preserves authentication and client cookies in the same response', async ({
  request,
  baseURL,
}) => {
  const headers = { Origin: baseURL! };
  const email = `adapter-${crypto.randomUUID()}@example.test`;
  const registered = await request.post('/api/auth/register', {
    headers,
    data: { email, language: 'en' },
  });
  expect(registered.status()).toBe(202);
  const outbox = z
    .object({ messages: z.array(z.object({ recipient: z.string(), text: z.string() })) })
    .parse(await (await request.get('/api/auth/email-preview')).json());
  const link = outbox.messages
    .find((message) => message.recipient === email)
    ?.text.match(/http[^\s]+#email=[\w-]+/)?.[0];
  if (!link) {
    throw Error('Missing local verification link');
  }
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('email');
  const inspected = await request.post('/api/auth/email/inspect', { headers, data: { token } });
  const { salt } = z.object({ salt: z.string() }).parse(await inspected.json());
  const response = await request.post('/api/auth/email/complete', {
    // Model a fresh client so approval must deliver both independent cookies.
    headers: { ...headers, Cookie: '' },
    data: {
      token,
      termsAccepted: true,
      clientHash: await deriveClientHash('Adapter-test-password-123', salt),
      language: 'en',
    },
  });
  expect(response.status()).toBe(200);
  const names = response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value.split('=', 1)[0]);
  expect(names).toContain('ritm_browser');
  expect(names).toContain('daymerit_preview');
  const profile = await request.get('/api/profile');
  expect(profile.status()).toBe(200);
  expect(await profile.json()).toMatchObject({ email, emailVerified: true });
});

test('preview adapter keeps immutable redirects and bounds streamed request bodies', async ({
  request,
  baseURL,
}) => {
  for (const path of [
    '/connect',
    '/connect.html',
    '/connect-page.js',
    '/landing',
    '/landing.js',
    '/landing.html',
  ]) {
    const retired = await request.get(path, { maxRedirects: 0 });
    expect(retired.status(), path).toBe(404);
  }
  const redirect = await request.get(`${INFO}/terms.html`, { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  expect(redirect.headers().location).toBe(`${INFO}/terms`);
  expect(redirect.headers()['set-cookie']).toBeUndefined();
  const oversized = await request.post('/api/auth/password-init', {
    headers: { Origin: baseURL! },
    data: { email: `${'a'.repeat(200_000)}@example.test` },
  });
  expect(oversized.status()).toBe(413);
});
