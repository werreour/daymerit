import assert from 'node:assert/strict';
import { deriveClientHash } from '../src/shared/password-kdf.js';
import { afterAll, describe, test } from 'vitest';
import { telegramAccount } from '../src/server/models/users.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import { database } from './database.js';
import worker, {
  createMemoryRateLimits,
  type RequestOptions,
  passwordRequest,
  sqlRow,
  tokenFrom,
} from './support.js';

describe('email auth, Telegram linking, and OAuth PKCE lifecycle', () => {
  const { DB, sqlite } = database();
  const emails: string[] = [];
  const env = {
    EMAIL: {
      async send(mail: { text: string }) {
        emails.push(mail.text);
        return { messageId: 'test' };
      },
    },
    DB,
    ...createMemoryRateLimits().bindings,
    PASSWORD_PEPPER: 'test-only-pepper-never-use-for-real-accounts',
    TELEGRAM_BOT_USERNAME: 'TestBot',
    TELEGRAM_BOT_TOKEN: 'test-token',
    ASSETS: { fetch: () => new Response('assets') },
  };
  const origin = 'https://ritm.test';

  afterAll(() => {
    sqlite.close();
  });

  const request = async (
    path: string,
    { method = 'GET', data, cookie, headers = {} }: RequestOptions = {},
  ) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        ...(data ? { body: JSON.stringify(await passwordRequest(env, path, data)) } : {}),
      }),
      env,
    );

  test('completes email registration, Telegram linking/unlinking, OAuth DCR/PKCE/scopes/refresh/revocation, and logout', async () => {
    const started = await request('/api/auth/register', {
      method: 'POST',
      data: { email: 'Person@Example.test', password: 'a-long-test-password-123', language: 'en' },
    });
    assert.equal(started.status, 202);
    assert.equal(sqlite.prepare('SELECT * FROM account_emails').all().length, 0);
    const register = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: tokenFrom(emails[0] || ''), password: 'a-long-test-password-123' },
    });
    assert.equal(register.status, 200, await register.clone().text());
    const profile = (await register.json()).user;
    assert.equal(profile.email, 'person@example.test');
    assert.equal(profile.telegram, null);
    assert.equal(profile.whatsapp.implemented, false);
    const cookie = register.headers.get('Set-Cookie')!.split(';')[0]!;
    for (const attribute of ['HttpOnly', 'SameSite=Strict', 'Path=/api']) {
      assert.ok(register.headers.get('Set-Cookie')!.split('; ').includes(attribute));
    }
    assert.match(register.headers.get('Set-Cookie')!, /Secure/);
    const credentials = sqlRow(sqlite.prepare('SELECT * FROM account_emails').get());
    assert.notEqual(credentials.password_hash, 'a-long-test-password-123');
    assert.equal(String(credentials.password_hash).length, 64);
    assert.equal(
      (await request('/api/events', { cookie })).status,
      200,
      'Email accounts need no Telegram allowlist membership',
    );
    assert.equal(
      (
        await request('/api/auth/login', {
          method: 'POST',
          data: { email: 'person@example.test', password: 'wrong-test-password' },
        })
      ).status,
      401,
    );
    const login = await request('/api/auth/login', {
      method: 'POST',
      data: { email: 'PERSON@example.test', password: 'a-long-test-password-123' },
    });
    assert.equal(login.status, 200);
    assert.notEqual(login.headers.get('Set-Cookie')!.split(';')[0]!, cookie);
    assert.equal(
      (
        await request('/api/auth/register', {
          method: 'POST',
          data: { email: 'person@example.test', password: 'another-long-password' },
        })
      ).status,
      429,
    );

    // An unlisted Telegram user is now registered and can link to their email account.
    await telegramAccount(env, '999', 'en');
    assert.ok(
      sqlite
        .prepare(
          "SELECT user_id FROM linked_accounts WHERE provider='telegram' AND provider_id='999'",
        )
        .get(),
    );
    const link = await request('/api/account/telegram', { method: 'POST', cookie, data: {} });
    assert.equal(link.status, 200, await link.clone().text());
    const { challenge } = await link.json();
    assert.equal((await inspectTelegramAuth(env, challenge, '999')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge, '999', 'approve')).status, 'approved');
    const linked = await (await request('/api/profile', { cookie })).json();
    assert.equal(linked.telegram!.id, '999');
    assert.equal(linked.email, 'person@example.test');

    // OAuth discovery, DCR, cookie consent, PKCE, one-time codes, scopes and revocation.
    const metadata = await (await request('/.well-known/oauth-authorization-server')).json();
    assert.ok(metadata.code_challenge_methods_supported.includes('S256'));
    const client = (await (
      await request('/oauth/register', {
        method: 'POST',
        data: {
          client_name: '  Test assistant  ',
          redirect_uris: ['https://client.test/callback'],
          token_endpoint_auth_method: 'none',
        },
      })
    ).json()) as unknown as { client_id: string; client_name: string };
    assert.ok(client.client_id);
    assert.equal(client.client_name, 'Test assistant');
    const blankClient = (await (
      await request('/oauth/register', {
        method: 'POST',
        data: {
          client_name: '   \t  ',
          redirect_uris: ['https://client.test/callback'],
          token_endpoint_auth_method: 'none',
        },
      })
    ).json()) as unknown as { client_id: string; client_name: string };
    assert.equal(blankClient.client_name, 'AI assistant');
    assert.equal(
      sqlRow(sqlite.prepare('SELECT name FROM oauth_clients WHERE id=?').get(blankClient.client_id))
        .name,
      'AI assistant',
    );
    const verifier = 'v'.repeat(43);
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    );
    const pkce = btoa(String.fromCharCode(...digest))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
    const params = {
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      response_type: 'code',
      code_challenge: pkce,
      code_challenge_method: 'S256',
      scope: 'calendar:read',
      state: 'test-state',
      resource: `${origin}/mcp`,
    };
    assert.equal(
      (
        await request(
          `/oauth/authorize?${new URLSearchParams({
            ...params,
            redirect_uri: 'https://evil.test',
          }).toString()}`,
        )
      ).status,
      400,
    );
    assert.equal(
      (await request(`/api/oauth/consent?${new URLSearchParams(params).toString()}`)).status,
      401,
    );
    sqlite.exec("UPDATE browser_sessions SET approved_at=approved_at-901 WHERE status='approved'");
    const decide = (decision: string) =>
      request('/api/oauth/consent', { method: 'POST', cookie, data: { ...params, decision } });
    const stale = await decide('approve');
    assert.equal(stale.status, 401);
    assert.partialDeepStrictEqual(await stale.json(), { code: 'RECENT_AUTH_REQUIRED' });
    const denied = await decide('deny');
    assert.equal(
      new URL((await denied.json()).redirect).searchParams.get('error'),
      'access_denied',
    );
    assert.equal(sqlite.prepare('SELECT hash FROM oauth_codes').get(), undefined);
    const renewal = await request('/api/account/reauth', { method: 'POST', cookie, data: {} });
    assert.equal(renewal.status, 202);
    const { salt } = await renewal.json();
    const renewed = await request('/api/account/reauth', {
      method: 'POST',
      cookie,
      data: { clientHash: await deriveClientHash('a-long-test-password-123', salt) },
    });
    assert.equal(renewed.status, 200);
    const consent = await request('/api/oauth/consent', {
      method: 'POST',
      cookie,
      data: { ...params, decision: 'approve' },
    });
    assert.equal(consent.status, 200, await consent.clone().text());
    const redirect = new URL((await consent.json()).redirect);
    assert.equal(redirect.searchParams.get('state'), 'test-state');
    const form = async (data: Record<string, string>) =>
      worker.fetch(
        new Request(`${origin}/oauth/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(data),
        }),
        env,
      );
    const tokenArgs = {
      grant_type: 'authorization_code',
      code: redirect.searchParams.get('code')!,
      client_id: client.client_id,
      redirect_uri: params.redirect_uri,
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    };
    assert.equal((await form({ ...tokenArgs, code_verifier: 'x'.repeat(43) })).status, 400);
    const issued = await form(tokenArgs);
    assert.equal(issued.status, 200, await issued.clone().text());
    const tokens = await issued.json();
    assert.ok(tokens.access_token && tokens.refresh_token);
    assert.equal((await form(tokenArgs)).status, 400, 'Authorization codes cannot be reused');
    const mcp = async (access: string) =>
      worker.fetch(
        new Request(`${origin}/mcp`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        }),
        env,
      );
    const listed = await (await mcp(tokens.access_token)).json();
    assert.equal(listed.result.tools.length, 4, 'Read-only consent excludes write tools');
    const write = await worker.fetch(
      new Request(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'create_event',
            arguments: {
              id: 'not-allowed',
              date: '2026-12-07',
              time: '12:00',
              title: 'Test',
              points: 2,
            },
          },
        }),
      }),
      env,
    );
    assert.equal(write.status, 403);
    const refreshed = await form({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(refreshed.status, 200);
    const fresh = await refreshed.json();
    assert.notEqual(fresh.refresh_token, tokens.refresh_token);
    const connections = await (await request('/api/oauth/connections', { cookie })).json();
    assert.equal(connections.connections.length, 1);
    await request(`/api/oauth/connections/${connections.connections[0]!.id}`, {
      method: 'DELETE',
      cookie,
    });
    assert.equal((await mcp(fresh.access_token)).status, 401);
    const secondConsent = await request('/api/oauth/consent', {
      method: 'POST',
      cookie,
      data: { ...params, decision: 'approve' },
    });
    const secondCode = new URL((await secondConsent.json()).redirect).searchParams.get('code')!;
    const secondTokens = await (await form({ ...tokenArgs, code: secondCode })).json();
    const rotated = await (
      await form({
        grant_type: 'refresh_token',
        refresh_token: secondTokens.refresh_token,
        client_id: client.client_id,
      })
    ).json();
    assert.equal(
      (
        await form({
          grant_type: 'refresh_token',
          refresh_token: secondTokens.refresh_token,
          client_id: client.client_id,
        })
      ).status,
      400,
    );
    assert.equal(
      (await mcp(rotated.access_token)).status,
      401,
      'Refresh replay revokes the grant family',
    );
    const pending = await request('/api/account/telegram', { method: 'DELETE', cookie });
    assert.equal(pending.status, 202);
    const approval = (await pending.json()).challenge;
    await inspectTelegramAuth(env, approval, '999');
    await decideTelegramAuth(env, approval, '999', 'approve');
    const unlink = await request('/api/account/telegram', {
      method: 'DELETE',
      cookie,
      headers: { 'Daymerit-Approval': approval },
    });
    assert.equal(unlink.status, 200);
    assert.equal((await unlink.json()).telegram, null);
    await request('/api/auth/logout', { method: 'POST', cookie, data: {} });
    assert.equal((await request('/api/events', { cookie })).status, 401);
  });
});
