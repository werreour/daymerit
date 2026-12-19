import { app } from '../../src/server/routes.js';
import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { z } from 'zod';
import { hash } from '../../src/server/core/crypto.js';
import { fixture, issueBrowserSession, issueTestMcpAccess } from '../support.js';

describe('route and authentication boundaries', () => {
  const { env, sqlite, fetch } = fixture();
  const origin = 'https://ritm.test';
  const cookie = 'c'.repeat(43);
  const obsoleteBearer = 'obsolete-operator-token-'.repeat(2);
  let grantId = '';
  let token = '';

  beforeAll(async () => {
    const issued = await issueTestMcpAccess(env, '123');
    sqlite.exec("UPDATE users SET terms_accepted=1 WHERE id='123'");
    grantId = issued.id;
    token = issued.token;
    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash,expires_at,created_at,approved_at,user_id,auth_method) VALUES(?,?,?,?,'123','telegram')`,
      )
      .run(await hash(cookie), now + 3600_000, now, now);
  });

  afterAll(() => {
    sqlite.close();
  });

  test('MCP accepts only OAuth bearer tokens and rejects cookies or obsolete operator tokens', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    for (const headers of [
      { Cookie: `ritm_browser=${cookie}` },
      { Authorization: `Bearer ${obsoleteBearer}` },
    ]) {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body,
      });
      assert.equal(response.status, 401, 'MCP accepts OAuth bearer tokens only');
    }
    const allowed = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(allowed.status, 200);
  });

  test('rejects GET on POST-only OAuth endpoints and rejects obsolete operator headers on browser APIs', async () => {
    for (const path of ['/oauth/token', '/oauth/register', '/oauth/revoke']) {
      const response = await fetch(`${origin}${path}`);
      assert.equal(response.status, 405);
      assert.deepEqual(await response.json(), { error: 'invalid_request' });
    }
    for (const path of [
      '/api/calendar?month=2026-12',
      '/api/events',
      '/api/profile',
      '/api/rubric',
    ]) {
      const response = await fetch(`${origin}${path}`, {
        headers: {
          Authorization: `Bearer ${obsoleteBearer}`,
          'X-Ritm-User-Id': '123',
        },
      });
      assert.equal(response.status, 401, `Bearer/user-selector rejected on ${path}`);
    }
  });

  test('rejects removed internal /api/bot/* and /api/auth/bot/* endpoints without creating accounts', async () => {
    const removedChallenge = 'a'.repeat(43);
    for (const [path, method] of [
      ['/api/bot/profile?userId=998', 'GET'],
      ['/api/bot/turn', 'POST'],
      ['/api/bot/route', 'POST'],
      ['/api/bot/summary', 'POST'],
      ['/api/bot/state', 'POST'],
      ['/api/bot/tool', 'POST'],
      ['/api/bot/unknown', 'POST'],
    ] as const) {
      const unauthenticated = await fetch(`${origin}${path}`, {
        method,
        headers: {
          Origin: origin,
          Authorization: `Bearer ${obsoleteBearer}`,
          'X-Ritm-User-Id': '998',
          'Content-Type': 'application/json',
        },
        ...(method === 'POST' ? { body: JSON.stringify({ userId: '998' }) } : {}),
      });
      assert.equal(unauthenticated.status, 401, `Unauthenticated ${path} rejected`);
      const withCookie = await fetch(`${origin}${path}`, {
        method,
        headers: {
          Origin: origin,
          Cookie: `ritm_browser=${cookie}`,
          'Content-Type': 'application/json',
        },
        ...(method === 'POST' ? { body: JSON.stringify({ userId: '998' }) } : {}),
      });
      assert.equal(withCookie.status, 404, `Removed ${path} not found even with valid session`);
    }
    for (const action of ['inspect', 'decide'] as const) {
      const path = `/api/auth/bot/${removedChallenge}/${action}`;
      const noOrigin = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${obsoleteBearer}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId: '998', decision: 'approve' }),
      });
      assert.equal(noOrigin.status, 403, `POST ${path} without Origin rejected`);
      const sameOrigin = await fetch(`${origin}${path}`, {
        method: 'POST',
        headers: {
          Origin: origin,
          Authorization: `Bearer ${obsoleteBearer}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ userId: '998', decision: 'approve' }),
      });
      assert.equal(sameOrigin.status, 404, `Removed ${path} returns 404`);
    }
    assert.equal(sqlite.prepare("SELECT id FROM users WHERE id='998'").get(), undefined);
  });

  test('enforces exact scope matching on OAuth refresh token rotation', async () => {
    const now = Date.now();
    const refresh = `rrt_${'r'.repeat(43)}`;
    sqlite
      .prepare("INSERT INTO oauth_tokens(hash,grant_id,kind,expires_at) VALUES(?,?,'refresh',?)")
      .run(await hash(refresh), grantId, now + 3600_000);
    const refreshRequest = (scope: string) =>
      fetch(`${origin}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refresh,
          client_id: grantId,
          scope,
        }),
      });
    const narrowed = await refreshRequest('calendar:read');
    assert.equal(narrowed.status, 400);
    assert.equal(
      z.object({ error: z.string() }).parse(await narrowed.json()).error,
      'invalid_scope',
      'Never grant broader scope than requested',
    );
    const sameScopes = await refreshRequest('calendar:write calendar:read');
    assert.equal(sameScopes.status, 200, 'Reordered equivalent scopes must rotate successfully');
  });
});

test('each registered browser API rejects a foreign origin and private routes require a verified account', async ({
  onTestFinished,
}) => {
  const { env, sqlite, fetch } = fixture();
  onTestFinished(() => sqlite.close());
  const cookie = await issueBrowserSession(env, 'unverified', 'email');
  const origin = 'https://ritm.test';
  const publicPaths = new Set([
    '/api/visit',
    '/api/auth/email-preview',
    '/api/auth/register',
    '/api/auth/resend',
    '/api/auth/forgot-password',
    '/api/auth/password-init',
    '/api/auth/login',
    '/api/auth/email/inspect',
    '/api/auth/email/complete',
    '/api/auth/options',
    '/api/auth/telegram/agreement',
    '/api/auth/whatsapp/request',
    '/api/auth/discord/callback',
    '/api/auth/discord/complete',
    '/api/auth/discord/request',
    '/api/auth/request',
    '/api/auth/status',
    '/api/auth/logout',
  ]);
  const tested = new Set<string>();
  for (const route of app.routes) {
    const { path } = route;
    if (
      !path.startsWith('/api/') ||
      path.includes('*') ||
      (route.method === 'ALL' && path !== '/api/profile')
    ) {
      continue;
    }
    const method = route.method === 'ALL' ? 'GET' : route.method;
    const key = `${method} ${path}`;
    if (tested.has(key)) {
      continue;
    }
    tested.add(key);
    const send = (headers: Record<string, string>) =>
      fetch(origin + path.replace(':id', 'test'), { method, headers });
    assert.equal(
      (await send({ Origin: 'https://other.example.test', Cookie: cookie })).status,
      403,
      key,
    );
    if (method !== 'GET') {
      assert.equal((await send({ Cookie: cookie })).status, 403, key);
    }
    if (publicPaths.has(path)) {
      continue;
    }
    assert.equal((await send({ Origin: origin })).status, 401, key);
    if (key !== 'GET /api/profile') {
      assert.equal((await send({ Origin: origin, Cookie: cookie })).status, 403, key);
    }
  }
  assert.ok(tested.has('PATCH /api/events/:id'));
  for (const path of publicPaths) {
    assert.ok(
      [...tested].some((key) => key.endsWith(` ${path}`)),
      path,
    );
  }
});
