import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import {
  ApiError,
  connectionsPagePath,
  getTelegramLinkStatus,
  isConflictError,
  isUnauthorizedError,
  listConnections,
  oauthConsentDecisionSchema,
  parseRetryAfterSeconds,
  requestConditionalJson,
  requestJson,
  startTelegramLink,
} from '../../src/client/api/index.js';
import { encodeConnectionCursor } from '../../src/shared/connections-api.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';
import { z } from 'zod';

describe('client API transport and Preact signal stores', () => {
  const originalGlobalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalGlobalFetch;
  });

  test('transport layer enforces headers, no-store, 304, structured ApiError, Retry-After, and no automatic retries', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    let responder: (url: string, init?: RequestInit) => Response = () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 });

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return responder(url, init);
    };

    try {
      const schema = z.object({ ok: z.boolean() });
      const res = await requestJson('/api/profile', {
        method: 'PATCH',
        data: { language: 'en' },
        expectedAccount: 'user-a',
        headers: { [ACCOUNT_PRECONDITION_HEADER]: 'stale-account' },
        schema,
      });
      assert.deepEqual(res, { ok: true });
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.init?.cache, 'no-store');
      assert.equal(calls[0]?.init?.credentials, 'same-origin');
      const headers = new Headers(calls[0]?.init?.headers);
      assert.equal(headers.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');
      assert.equal(headers.get('Content-Type'), 'application/json');

      responder = () => new Response(null, { status: 304 });
      const notModified = await requestConditionalJson('/api/rubric', {
        schema,
        expectedAccount: 'user-a',
        etag: '"v1"',
      });
      assert.deepEqual(notModified, { changed: false });
      const condHeaders = new Headers(calls[1]?.init?.headers);
      assert.equal(condHeaders.get('If-None-Match'), '"v1"');

      responder = () =>
        new Response(JSON.stringify({ error: 'Calendar changed.' }), { status: 409 });
      await assert.rejects(
        requestJson('/api/profile', { method: 'PATCH', data: { language: 'de' } }),
        (error: unknown) =>
          isConflictError(error) && error instanceof ApiError && error.status === 409,
      );
      // Single call — no automatic write retry.
      assert.equal(calls.length, 3);

      responder = () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      await assert.rejects(requestJson('/api/profile'), (error: unknown) =>
        isUnauthorizedError(error),
      );

      // Telegram link start pins expectedAccount; challenge-scoped status poll omits it for adoption.
      responder = () =>
        new Response(
          JSON.stringify({
            botUrl: 'https://t.me/daymerit_bot?start=tok-1',
            challenge: 'tok-1',
            expiresAt: 1_900_000_000_000,
          }),
          { status: 200 },
        );
      await startTelegramLink({ expectedAccount: 'user-a' });
      const startHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(startHeaders.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');

      responder = () => new Response(JSON.stringify({ status: 'approved' }), { status: 200 });
      const linkStatus = await getTelegramLinkStatus({ challenge: 'tok-1' });
      assert.deepEqual(linkStatus, { status: 'approved' });
      const statusHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(statusHeaders.get(ACCOUNT_PRECONDITION_HEADER), null);

      // Retry-After parsing and propagation (bounded, never auto-retried at transport layer).
      assert.equal(parseRetryAfterSeconds('12'), 12);
      assert.equal(parseRetryAfterSeconds('999999'), 3600);
      assert.equal(parseRetryAfterSeconds('0'), 0);
      assert.equal(parseRetryAfterSeconds('-5'), undefined);
      assert.equal(parseRetryAfterSeconds('not-a-date'), undefined);
      const futureDate = new Date(Date.now() + 25_000).toUTCString();
      const parsedFuture = parseRetryAfterSeconds(futureDate);
      assert.ok(parsedFuture !== undefined && parsedFuture >= 20 && parsedFuture <= 30);

      const callsBefore429: number = calls.length;
      responder = () =>
        new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
          status: 429,
          headers: { 'Retry-After': '17' },
        });
      await assert.rejects(
        requestJson('/api/events'),
        (error: unknown) =>
          error instanceof ApiError && error.status === 429 && error.retryAfterSeconds === 17,
      );
      assert.equal(calls.length, callsBefore429 + 1);

      responder = () =>
        new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
          status: 429,
          headers: { 'Retry-After': '99999' },
        });
      await assert.rejects(
        requestConditionalJson('/api/rubric', { schema }),
        (error: unknown) =>
          error instanceof ApiError && error.status === 429 && error.retryAfterSeconds === 3600,
      );

      // A26: Non-OK body SyntaxError falls back to ApiError, while AbortError during json() rethrows.
      responder = () => new Response('<html>502 Bad Gateway</html>', { status: 502 });
      await assert.rejects(
        requestJson('/api/profile', { fallbackError: 'Could not load activities.' }),
        (error: unknown) => error instanceof ApiError && error.status === 502,
      );

      const abortController = new AbortController();
      globalThis.fetch = async (_input, init) => {
        const fakeResponse = new Response(null, { status: 500 });
        Object.defineProperty(fakeResponse, 'json', {
          value: async () => {
            abortController.abort();
            assert.equal(init?.signal?.aborted, true);
            throw new DOMException('Aborted', 'AbortError');
          },
        });
        return fakeResponse;
      };
      await assert.rejects(requestJson('/api/profile', { signal: abortController.signal }), {
        name: 'AbortError',
      });

      // B14 #7: oauthConsentDecisionSchema restricts redirects to https or loopback http.
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'https://assistant.example/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://127.0.0.1:8770/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://localhost:3000/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'javascript:alert(1)' }).success,
        false,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'data:text/html,hi' }).success,
        false,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://evil.example/cb' }).success,
        false,
      );

      // B5: listConnections preserves scope/created_at and keyset nextCursor.
      const nextConnCursor = encodeConnectionCursor({ created_at: 1765195200, id: 'grant-1' });
      assert.equal(connectionsPagePath(), '/api/oauth/connections');
      assert.equal(
        connectionsPagePath({ cursor: nextConnCursor }),
        `/api/oauth/connections?cursor=${encodeURIComponent(nextConnCursor)}`,
      );
      globalThis.fetch = async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            connections: [
              {
                id: 'grant-1',
                name: 'ChatGPT',
                scope: 'calendar:read calendar:write',
                created_at: 1765195200,
              },
            ],
            nextCursor: nextConnCursor,
          }),
          { status: 200 },
        );
      };
      const connPage = await listConnections({ expectedAccount: 'user-a', cursor: nextConnCursor });
      assert.equal(connPage.connections.length, 1);
      assert.equal(connPage.connections[0]?.scope, 'calendar:read calendar:write');
      assert.equal(connPage.connections[0]?.created_at, 1765195200);
      assert.equal(connPage.nextCursor, nextConnCursor);
      const connHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(connHeaders.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
