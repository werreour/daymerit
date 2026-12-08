import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { z } from 'zod';
import { sendAccountEmail } from '../src/server/use-cases/auth/mail.js';
import { HttpError } from '../src/shared/errors.js';
import { fixture } from './support.js';

describe('account mail transport', () => {
  const originalFetch = globalThis.fetch;
  let sqlite: { close(): void; prepare: ReturnType<typeof fixture>['sqlite']['prepare'] } | null =
    null;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    sqlite?.close();
    sqlite = null;
  });

  test('uses Resend with opaque idempotency, sanitizes provider failures without retry/fallback, supports preview, and retains native fallback', async () => {
    const created = fixture();
    const { env, emails } = created;
    sqlite = created.sqlite;
    const calls: { key: string; to: string }[] = [];
    let mode: 'ok' | 'limited' | 'malformed' | 'timeout' | 'redirect' = 'ok';
    globalThis.fetch = async (input, init) => {
      assert.equal(input, 'https://api.resend.com/emails');
      assert.equal(init?.method, 'POST');
      assert.equal(init.redirect, 'manual');
      assert.ok(init.signal);
      const headers = new Headers(init.headers);
      assert.equal(headers.get('Authorization'), 'Bearer test-only-resend-key');
      const message = z
        .object({
          from: z.string(),
          to: z.string(),
          text: z.string(),
          html: z.string(),
          subject: z.string(),
        })
        .parse(JSON.parse(z.string().parse(init.body)));
      assert.equal(message.from, 'Daymerit <noreply@automation.daymerit.io>');
      assert.ok(message.text.includes('#email=test-token'));
      const key = headers.get('Idempotency-Key') || '';
      assert.match(key, /^account-[a-f0-9]{64}$/);
      calls.push({ key, to: message.to });
      if (mode === 'timeout') {
        throw new DOMException('private upstream details', 'TimeoutError');
      }
      if (mode === 'redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://other.example.test' },
        });
      }
      if (mode === 'limited') {
        return new Response('private upstream details', { status: 429 });
      }
      if (mode === 'malformed') {
        return Response.json({ accepted: true });
      }
      return Response.json({ id: '550e8400-e29b-41d4-a716-446655440000' });
    };

    env.RESEND_API_KEY = 'test-only-resend-key';
    const request = new Request('https://daymerit.test');
    const send = () =>
      sendAccountEmail(
        request,
        env,
        'person@example.test',
        'en',
        'https://daymerit.test/#email=test-token',
        false,
      );
    await send();
    await send();
    assert.equal(calls[0]?.key, calls[1]?.key, 'Same email uses the same opaque idempotency key');
    assert.equal(emails.length, 0, 'Resend takes precedence over the native binding');
    for (const failure of ['limited', 'malformed', 'timeout', 'redirect'] as const) {
      mode = failure;
      const before = calls.length;
      await assert.rejects(
        send(),
        (error: unknown) =>
          error instanceof HttpError &&
          error.status === 503 &&
          error.message === 'Could not send email. Please try again.',
      );
      assert.equal(calls.length, before + 1, 'No automatic retry');
      assert.equal(emails.length, 0, 'No fallback send after provider failure');
    }
    env.EMAIL_PREVIEW = 'true';
    const before = calls.length;
    await sendAccountEmail(
      new Request('http://localhost'),
      env,
      'local@example.test',
      'en',
      'http://localhost/#email=test-token',
      false,
    );
    assert.equal(calls.length, before, 'Local preview never calls Resend');
    assert.equal(
      created.sqlite.prepare('SELECT count(*) AS total FROM local_email_preview').get()?.total,
      1,
    );
    delete env.RESEND_API_KEY;
    delete env.EMAIL_PREVIEW;
    await send();
    assert.equal(emails.length, 1, 'Existing native installations retain compatibility');
  });
});
