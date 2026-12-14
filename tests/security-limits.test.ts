import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../src/server/core/crypto.js';
import type { Env } from '../src/server/core/types.js';
import { normalizeClientIp } from '../src/server/http/middlewares/rate-limit.js';
import { acceptBotRegistration } from '../src/server/models/users.js';
import { database } from './database.js';
import worker, {
  mockResend,
  createMemoryRateLimits,
  fixture,
  issueBrowserSession,
  issueTestMcpAccess,
  sqlRow,
  testJson,
} from './support.js';

const origin = 'https://ritm.test';

function assertRetryAfter(response: Response, label: string): number {
  assert.equal(response.status, 429, `${label}: expected 429`);
  const header = response.headers.get('Retry-After');
  assert.ok(header, `${label}: missing Retry-After header`);
  assert.match(header, /^[1-9]\d*$/, `${label}: Retry-After must be a positive integer`);
  return Number(header);
}

async function testOriginalQuotasAndRetryAfter(): Promise<void> {
  const { env, fetch, sqlite, emails } = fixture();
  try {
    const post = (path: string, data: unknown, headers: Record<string, string> = {}) =>
      fetch(origin + path, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(data),
      });

    for (let index = 0; index < 60; index++) {
      assert.equal((await post('/api/auth/email/inspect', { token: 't'.repeat(43) })).status, 410);
    }
    assertRetryAfter(
      await post('/api/auth/email/inspect', { token: 't'.repeat(43) }),
      'email/inspect',
    );

    for (let index = 0; index < 60; index++) {
      assert.equal(
        (
          await fetch(`${origin}/oauth/token`, {
            method: 'POST',
            body: new URLSearchParams({ grant_type: 'invalid' }),
          })
        ).status,
        400,
      );
    }
    assertRetryAfter(
      await fetch(`${origin}/oauth/revoke`, {
        method: 'POST',
        body: new URLSearchParams({ token: 'invalid' }),
      }),
      'oauth/revoke',
    );

    await acceptBotRegistration(env, '123');
    await acceptBotRegistration(env, '456');
    const now = Math.floor(Date.now() / 1000);
    const cookie = 'c'.repeat(43);
    sqlite
      .prepare(
        'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at) VALUES(?,?,?,?,?,?)',
      )
      .run('456', 'existing@example.test', 'hash', 'salt', now, now);
    sqlite
      .prepare(
        "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id) VALUES(?,?,'approved',?,?,?,?,?,?)",
      )
      .run(await hash(cookie), 'limit-session', now, now + 3600, now, now, '{}', '123');
    const headers = { Cookie: `ritm_browser=${cookie}` };
    const existing = await post('/api/account/email', { email: 'existing@example.test' }, headers);
    assert.equal(existing.status, 202, 'Another account email is not disclosed');
    assert.equal(emails.length, 0, 'No linking mail sent for another account');
    const fresh = await post('/api/account/email', { email: 'fresh@example.test' }, headers);
    assert.equal(fresh.status, existing.status);
    assert.deepEqual(await testJson(fresh), await testJson(existing));
    assert.equal(emails.length, 1);
    for (let index = 0; index < 3; index++) {
      assert.equal(
        (await post('/api/account/email', { email: `occupied${index}@example.test` }, headers))
          .status,
        202,
      );
    }
    assertRetryAfter(
      await post('/api/account/email', { email: 'another@example.test' }, headers),
      'account/email',
    );

    const { token: credential } = await issueTestMcpAccess(env, '123');
    for (let index = 0; index < 120; index++) {
      assert.equal(
        (
          await post(
            '/mcp',
            { jsonrpc: '2.0', id: index, method: 'ping' },
            { Authorization: `Bearer ${credential}` },
          )
        ).status,
        200,
      );
    }
    assertRetryAfter(
      await post(
        '/mcp',
        { jsonrpc: '2.0', id: 121, method: 'ping' },
        { Authorization: `Bearer ${credential}` },
      ),
      'mcp',
    );
  } finally {
    sqlite.close();
  }
}

async function testStrictGlobalD1WindowsAcrossEdgeLocations(): Promise<void> {
  const { DB, sqlite } = database();
  const rateLimits = createMemoryRateLimits();
  const env: Env = {
    DB,
    ...rateLimits.bindings,
    PASSWORD_PEPPER: 'test-only-pepper-never-use-for-real-accounts',
    PUBLIC_URL: origin,
    ASSETS: { fetch: () => new Response('assets') },
    ...mockResend(),
  };
  try {
    // Exhaust oauthToken 60/60s, then reset ONLY native PoP counters (simulating another PoP).
    for (let index = 0; index < 60; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/oauth/token`, {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '198.51.100.10' },
          body: new URLSearchParams({ grant_type: 'invalid' }),
        }),
        env,
      );
      assert.equal(res.status, 400);
    }
    rateLimits.reset();
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/oauth/token`, {
          method: 'POST',
          headers: { 'CF-Connecting-IP': '198.51.100.10' },
          body: new URLSearchParams({ grant_type: 'invalid' }),
        }),
        env,
      ),
      'oauthToken strict global D1 across PoPs',
    );

    // Exhaust emailToken 60/60s, reset ONLY native PoP counters -> strict global D1 still blocks.
    for (let index = 0; index < 60; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/api/auth/email/inspect`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.11',
          },
          body: JSON.stringify({ token: 'x'.repeat(43) }),
        }),
        env,
      );
      assert.equal(res.status, 410);
    }
    rateLimits.reset();
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/email/inspect`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.11',
          },
          body: JSON.stringify({ token: 'x'.repeat(43) }),
        }),
        env,
      ),
      'emailToken strict global D1 across PoPs',
    );

    // Exhaust mcpUser 120/60s across two distinct IPs -> strict global D1 blocks #121.
    const { token } = await issueTestMcpAccess(env, 'global-mcp-user');
    for (let index = 0; index < 120; index++) {
      const ip = index < 60 ? '198.51.100.20' : '198.51.100.21';
      const res = await worker.fetch(
        new Request(`${origin}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'CF-Connecting-IP': ip,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: index, method: 'ping' }),
        }),
        env,
      );
      assert.equal(res.status, 200);
    }
    rateLimits.reset();
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/mcp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'CF-Connecting-IP': '198.51.100.22',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 121, method: 'ping' }),
        }),
        env,
      ),
      'mcpUser strict global D1 across PoPs',
    );
  } finally {
    sqlite.close();
  }
}

async function testNoCrossWindowBurnAndZeroDeniedWrites(): Promise<void> {
  const { env, fetch, sqlite } = fixture();
  try {
    const ip = '203.0.113.42';
    const mailIpHash = await hash(`mail-ip:${ip}`);
    const mailMinuteHash = await hash('mail-minute:cooldown@example.test');
    const mailHourHash = await hash('mail-hour:cooldown@example.test');

    const postMail = (path: string, email: string, headers: Record<string, string> = {}) =>
      fetch(origin + path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': ip,
          ...headers,
        },
        body: JSON.stringify({ email, language: 'en' }),
      });

    assert.equal((await postMail('/api/auth/register', 'cooldown@example.test')).status, 202);
    for (let attempt = 0; attempt < 5; attempt++) {
      assertRetryAfter(
        await postMail('/api/auth/resend', 'cooldown@example.test'),
        `mail-minute block #${attempt}`,
      );
    }
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(mailIpHash)).count,
      1,
      'Denied mail-minute requests never burn mail-ip',
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(mailMinuteHash))
        .count,
      1,
      'Denied mail-minute requests never increment mail-minute',
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(mailHourHash))
        .count,
      1,
      'Denied mail-minute requests never burn mail-hour',
    );

    // Email attach: already-linked 409 burns nothing; mail-minute block burns no sibling windows.
    const linkedCookie = await issueBrowserSession(env, 'already-linked-user');
    const now = Math.floor(Date.now() / 1000);
    sqlite
      .prepare(
        'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at) VALUES(?,?,?,?,?,?)',
      )
      .run('already-linked-user', 'linked@example.test', 'h', 's', now, now);
    const conflict = await postMail('/api/account/email', 'new@example.test', {
      Cookie: linkedCookie,
    });
    assert.equal(conflict.status, 409);
    assert.equal(
      sqlite
        .prepare('SELECT count FROM request_limits WHERE key=?')
        .get(await hash('email-attach-user:already-linked-user')),
      undefined,
      '409 already-linked never burns email-attach-user',
    );

    const freshCookie = await issueBrowserSession(env, 'attach-user');
    assert.equal(
      (await postMail('/api/account/email', 'attach-once@example.test', { Cookie: freshCookie }))
        .status,
      202,
    );
    assertRetryAfter(
      await postMail('/api/account/email', 'attach-once@example.test', { Cookie: freshCookie }),
      'email-attach cooldown',
    );
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT count FROM request_limits WHERE key=?')
          .get(await hash('email-attach-user:attach-user')),
      ).count,
      1,
      'Denied email-attach cooldown never burns email-attach-user',
    );

    // Login: exhausting auth-email (10/15m) must not burn auth-ip (40/15m).
    const loginIp = '203.0.113.77';
    const authIpHash = await hash(`auth-ip:${loginIp}`);
    const authEmailHash = await hash('auth-email:target@example.test');
    for (let index = 0; index < 10; index++) {
      const res = await fetch(`${origin}/api/auth/login`, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': loginIp,
        },
        body: JSON.stringify({ email: 'target@example.test', clientHash: '0'.repeat(64) }),
      });
      assert.equal(res.status, 401);
    }
    for (let index = 0; index < 5; index++) {
      assertRetryAfter(
        await fetch(`${origin}/api/auth/login`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': loginIp,
          },
          body: JSON.stringify({ email: 'target@example.test', clientHash: '0'.repeat(64) }),
        }),
        `auth-email block #${index}`,
      );
    }
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(authIpHash)).count,
      10,
      'Denied auth-email attempts never burn auth-ip',
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(authEmailHash))
        .count,
      10,
      'Denied auth-email attempts write zero rows',
    );
  } finally {
    sqlite.close();
  }
}

async function testIpNormalizationSpoofingAndFailClosedBindings(): Promise<void> {
  assert.equal(normalizeClientIp('203.0.113.5'), '203.0.113.5');
  assert.equal(normalizeClientIp('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(normalizeClientIp('0:0:0:0:0:ffff:cb00:7105'), '203.0.113.5');
  assert.equal(normalizeClientIp('::FFFF:203.0.113.5'), '203.0.113.5');
  assert.equal(normalizeClientIp('2001:db8:abcd:12::1'), '2001:db8:abcd:12::/64');
  assert.equal(
    normalizeClientIp('2001:0db8:abcd:0012:ffff:ffff:ffff:ffff'),
    '2001:db8:abcd:12::/64',
  );
  assert.notEqual(normalizeClientIp('2001:db8:abcd:13::1'), '2001:db8:abcd:12::/64');
  assert.equal(normalizeClientIp('fe80::1%eth0'), 'fe80::/64');
  assert.equal(normalizeClientIp('fe80::2%en0'), 'fe80::/64');
  assert.equal(normalizeClientIp(null), 'missing-ip');
  assert.equal(normalizeClientIp(''), 'missing-ip');
  assert.equal(normalizeClientIp('not-an-ip'), 'missing-ip');
  assert.equal(normalizeClientIp('1.2.3.4/24'), 'missing-ip');
  assert.equal(normalizeClientIp('0177.0.0.1'), 'missing-ip');
  assert.equal(normalizeClientIp('[2001:db8::1]'), 'missing-ip');

  const { env, fetch, sqlite } = fixture();
  try {
    // Two different IPv6 /128 addresses in the same /64 share one oauthRegister (20/h) bucket.
    for (let index = 0; index < 20; index++) {
      const host = (index + 1).toString(16);
      const res = await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': `2001:db8:abcd:12::${host}`,
          'X-Forwarded-For': `198.51.100.${index + 1}`,
        },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      });
      assert.equal(res.status, 201);
    }
    assertRetryAfter(
      await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '2001:0db8:abcd:0012:dead:beef::99',
          'X-Forwarded-For': '198.51.100.250',
        },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      }),
      'IPv6 /64 shared bucket',
    );

    // IPv4-mapped IPv6 shares the exact same bucket as canonical IPv4.
    for (let index = 0; index < 20; index++) {
      const res = await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': index % 2 === 0 ? '203.0.113.9' : '::ffff:203.0.113.9',
        },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      });
      assert.equal(res.status, 201);
    }
    assertRetryAfter(
      await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '0:0:0:0:0:ffff:cb00:7109',
        },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      }),
      'IPv4-mapped IPv6 shared bucket',
    );

    // Missing and malformed CF-Connecting-IP share one conservative bucket, ignoring X-Forwarded-For.
    for (let index = 0; index < 20; index++) {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `203.0.113.${index + 10}`,
      };
      if (index % 2 === 1) {
        headers['CF-Connecting-IP'] = `bad-ip-${index}`;
      }
      const res = await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      });
      assert.equal(res.status, 201);
    }
    assertRetryAfter(
      await fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': 'invalid-header',
          'X-Forwarded-For': '192.0.2.55',
        },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      }),
      'missing/bad IP shared conservative bucket',
    );

    // Missing required native binding fails closed with 500 (never fails open).
    const brokenEnv = { ...env };
    Reflect.deleteProperty(brokenEnv, 'RL_BURST_60M');
    const oauthFailClosed = await worker.fetch(
      new Request(`${origin}/oauth/authorize?client_id=missing`),
      brokenEnv,
    );
    assert.equal(oauthFailClosed.status, 500);
    const apiFailClosed = await worker.fetch(
      new Request(`${origin}/api/auth/password-init`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@example.test' }),
      }),
      brokenEnv,
    );
    assert.equal(apiFailClosed.status, 500);
  } finally {
    sqlite.close();
  }
}

async function testPreDbNativeShieldsAndMemoryReset(): Promise<void> {
  let dbCalls = 0;
  const { DB, sqlite } = database(() => {
    dbCalls++;
  });
  let currentNow = 2_000_000;
  const rateLimits = createMemoryRateLimits(() => currentNow);
  const env: Env = {
    DB,
    ...rateLimits.bindings,
    PASSWORD_PEPPER: 'test-only-pepper-never-use-for-real-accounts',
    PUBLIC_URL: origin,
    ASSETS: { fetch: () => new Response('assets') },
    ...mockResend(),
  };
  try {
    // 1. /mcp invalid-Bearer flood blocked at 120/60s with 0 D1 queries.
    const mcpIp = '198.51.100.80';
    for (let index = 0; index < 120; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/mcp`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer rat_${'a'.repeat(43)}`,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': mcpIp,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: index, method: 'ping' }),
        }),
        env,
      );
      assert.equal(res.status, 401);
    }
    const dbBeforeMcpBlock = dbCalls;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/mcp`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer rat_${'a'.repeat(43)}`,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': mcpIp,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 121, method: 'ping' }),
        }),
        env,
      ),
      'mcpPreAuth shield',
    );
    assert.equal(dbCalls, dbBeforeMcpBlock, 'mcpPreAuth blocks before any D1 lookup');

    // 2. /oauth/authorize flood blocked at 60/60s with 0 D1 queries.
    const authzIp = '198.51.100.81';
    for (let index = 0; index < 60; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/oauth/authorize?client_id=unknown`, {
          headers: { 'CF-Connecting-IP': authzIp },
        }),
        env,
      );
      assert.equal(res.status, 400);
    }
    const dbBeforeAuthzBlock = dbCalls;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/oauth/authorize?client_id=unknown`, {
          headers: { 'CF-Connecting-IP': authzIp },
        }),
        env,
      ),
      'oauthAuthorize shield',
    );
    assert.equal(dbCalls, dbBeforeAuthzBlock, 'oauthAuthorize blocks before any D1 lookup');

    // 3. /api/auth/status flood blocked at 120/60s with 0 D1 queries.
    const statusIp = '198.51.100.82';
    for (let index = 0; index < 120; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/api/auth/status`, {
          headers: { 'CF-Connecting-IP': statusIp },
        }),
        env,
      );
      assert.equal(res.status, 200);
    }
    const dbBeforeStatusBlock = dbCalls;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/status`, {
          headers: { 'CF-Connecting-IP': statusIp },
        }),
        env,
      ),
      'authStatusPoll shield',
    );
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/options`, {
          headers: { 'CF-Connecting-IP': statusIp, Cookie: 'ritm_browser=synthetic' },
        }),
        env,
      ),
      'agreement options share the authStatusPoll shield',
    );
    assert.equal(dbCalls, dbBeforeStatusBlock, 'authStatusPoll blocks before any D1 lookup');

    // 4. /api/auth/password-init blocked at 60/60s with 0 D1 queries (before findEmailAccount).
    const saltIp = '198.51.100.83';
    for (let index = 0; index < 60; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/api/auth/password-init`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': saltIp,
          },
          body: JSON.stringify({ email: 'lookup@example.test' }),
        }),
        env,
      );
      assert.equal(res.status, 200);
    }
    const dbBeforeSaltBlock = dbCalls;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/password-init`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': saltIp,
          },
          body: JSON.stringify({ email: 'lookup@example.test' }),
        }),
        env,
      ),
      'passwordInit pre-DB shield',
    );
    assert.equal(dbCalls, dbBeforeSaltBlock, 'passwordInit native shield blocks with 0 D1 queries');

    // 5. /api/oauth/consent native per-user burst (20/60s).
    const consentCookie = await issueBrowserSession(env, 'consent-burst-user');
    for (let index = 0; index < 20; index++) {
      const res = await worker.fetch(
        new Request(`${origin}/api/oauth/consent`, {
          method: 'POST',
          headers: {
            Origin: origin,
            Cookie: consentCookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ client_id: 'unknown' }),
        }),
        env,
      );
      assert.equal(res.status, 400);
    }
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/oauth/consent`, {
          method: 'POST',
          headers: {
            Origin: origin,
            Cookie: consentCookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ client_id: 'unknown' }),
        }),
        env,
      ),
      'oauthConsent shield',
    );

    // 6. Native memory counters anchor to first request, advance cleanly, and reset deterministically.
    const blocked59 = await rateLimits.bindings.RL_BURST_60M.limit({
      key: `daymerit:oauthAuthorize:${authzIp}`,
    });
    assert.equal(blocked59.success, false);
    currentNow += 59;
    assert.equal(
      (await rateLimits.bindings.RL_BURST_60M.limit({ key: `daymerit:oauthAuthorize:${authzIp}` }))
        .success,
      false,
    );
    currentNow += 1;
    assert.equal(
      (await rateLimits.bindings.RL_BURST_60M.limit({ key: `daymerit:oauthAuthorize:${authzIp}` }))
        .success,
      true,
    );
    rateLimits.reset();
    const afterReset = await worker.fetch(
      new Request(`${origin}/oauth/authorize?client_id=unknown`, {
        headers: { 'CF-Connecting-IP': authzIp },
      }),
      env,
    );
    assert.equal(afterReset.status, 400);

    // 7. Blocked login and register requests never execute account_emails lookups.
    let accountEmailQueries = 0;
    const origPrepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = (query: string) => {
      if (/account_emails/i.test(query)) {
        accountEmailQueries++;
      }
      return origPrepare(query);
    };
    const lookupIp = '198.51.100.90';
    for (let index = 0; index < 10; index++) {
      await worker.fetch(
        new Request(`${origin}/api/auth/login`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': lookupIp,
          },
          body: JSON.stringify({ email: 'guarded@example.test', clientHash: '0'.repeat(64) }),
        }),
        env,
      );
    }
    const queriesBeforeLoginBlock = accountEmailQueries;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/login`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': lookupIp,
          },
          body: JSON.stringify({ email: 'guarded@example.test', clientHash: '0'.repeat(64) }),
        }),
        env,
      ),
      'login pre-account-lookup guard',
    );
    assert.equal(
      accountEmailQueries,
      queriesBeforeLoginBlock,
      'Rate-limited login never queries account_emails',
    );

    assert.equal(
      (
        await worker.fetch(
          new Request(`${origin}/api/auth/register`, {
            method: 'POST',
            headers: {
              Origin: origin,
              'Content-Type': 'application/json',
              'CF-Connecting-IP': lookupIp,
            },
            body: JSON.stringify({ email: 'guarded-mail@example.test', language: 'en' }),
          }),
          env,
        )
      ).status,
      202,
    );
    const queriesBeforeMailBlock = accountEmailQueries;
    assertRetryAfter(
      await worker.fetch(
        new Request(`${origin}/api/auth/register`, {
          method: 'POST',
          headers: {
            Origin: origin,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': lookupIp,
          },
          body: JSON.stringify({ email: 'guarded-mail@example.test', language: 'en' }),
        }),
        env,
      ),
      'register pre-account-lookup guard',
    );
    assert.equal(
      accountEmailQueries,
      queriesBeforeMailBlock,
      'Rate-limited registration never queries account_emails',
    );
  } finally {
    sqlite.close();
  }

  // 8. fixture().resetRateLimits() clears both D1 and native memory counters.
  const fx = fixture();
  try {
    for (let index = 0; index < 20; index++) {
      assert.equal(
        (
          await fx.fetch(`${origin}/oauth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
          })
        ).status,
        201,
      );
    }
    assertRetryAfter(
      await fx.fetch(`${origin}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
      }),
      'fixture before resetRateLimits',
    );
    fx.resetRateLimits();
    assert.equal(
      (
        await fx.fetch(`${origin}/oauth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ redirect_uris: ['https://client.test/cb'] }),
        })
      ).status,
      201,
      'fixture.resetRateLimits clears both D1 and native counters',
    );
  } finally {
    fx.sqlite.close();
  }
}

async function testConsentAndTelegramLinkPolicies(): Promise<void> {
  const fx = fixture();
  const native = createMemoryRateLimits();
  Object.assign(fx.env, native.bindings);
  const accountId = 'link-policy-user';
  const cookie = await issueBrowserSession(fx.env, accountId);
  const post = (path: string) =>
    fx.fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: 'unknown' }),
    });
  try {
    for (let index = 0; index < 20; index++) {
      assert.equal((await post('/api/oauth/consent')).status, 400);
    }
    native.reset(); // Fresh edge location, same globally exhausted D1 quota.
    assertRetryAfter(await post('/api/oauth/consent'), 'global consent quota');
    for (let index = 0; index < 5; index++) {
      assert.equal((await post('/api/account/telegram')).status, 200);
    }
    assertRetryAfter(await post('/api/account/telegram'), 'Telegram linking quota');
    native.reset();
    assertRetryAfter(await post('/api/account/telegram'), 'global Telegram linking quota');
    for (let index = 0; index < 20; index++) {
      await native.bindings.RL_BURST_20M.limit({ key: `daymerit:telegramLink:${accountId}` });
    }
    let quotaQueries = 0;
    const prepare = fx.env.DB.prepare.bind(fx.env.DB);
    fx.env.DB.prepare = (query: string) => {
      if (/request_limits/i.test(query)) {
        quotaQueries++;
      }
      return prepare(query);
    };
    assertRetryAfter(await post('/api/account/telegram'), 'Telegram linking burst shield');
    assert.equal(quotaQueries, 0, 'Native shield skips strict quota queries');
  } finally {
    fx.sqlite.close();
  }
}

async function testBrowserApiShields(): Promise<void> {
  let calls = 0;
  const { DB, sqlite } = database(() => {
    calls += 1;
  });
  const limits = createMemoryRateLimits();
  const env: Env = {
    DB,
    ...limits.bindings,
    PUBLIC_URL: origin,
    ASSETS: { fetch: () => new Response('assets') },
  };
  try {
    const headers = {
      Origin: origin,
      Cookie: `ritm_browser=${'a'.repeat(43)}`,
      'CF-Connecting-IP': '198.51.100.91',
    };
    for (let index = 0; index < 120; index += 1) {
      const response = await worker.fetch(new Request(`${origin}/api/calendar`, { headers }), env);
      assert.equal(response.status, 401);
    }
    const before = calls;
    for (const path of ['/api/calendar', '/api/profile', '/api/events', '/api/auth/logout']) {
      const response = await worker.fetch(
        new Request(origin + path, {
          headers,
          method: path.endsWith('logout') ? 'POST' : 'GET',
        }),
        env,
      );
      assertRetryAfter(response, `Browser pre-auth ${path}`);
    }
    assert.equal(calls, before, 'Exhausted native shield rejects fake cookies before D1');

    const cookie = await issueBrowserSession(env, 'browser-write-user');
    for (let index = 0; index < 120; index += 1) {
      const response = await worker.fetch(
        new Request(`${origin}/api/events`, {
          method: 'POST',
          headers: {
            Origin: origin,
            Cookie: cookie,
            'Content-Type': 'application/json',
            'CF-Connecting-IP': `203.0.113.${index + 1}`,
          },
          body: '{}',
        }),
        env,
      );
      assert.equal(response.status, 400);
    }
    const quota = sqlRow(
      sqlite
        .prepare('SELECT count FROM request_limits WHERE key = ?')
        .get(await hash('browser-write:browser-write-user')),
    );
    assert.equal(quota.count, 120);
    const denied = await worker.fetch(
      new Request(`${origin}/api/events`, {
        method: 'POST',
        headers: { Origin: origin, Cookie: cookie, 'CF-Connecting-IP': '203.0.113.1' },
        body: '{}',
      }),
      env,
    );
    assertRetryAfter(denied, 'Browser write user quota across IPs');
  } finally {
    sqlite.close();
  }
}

describe('security rate limits and pre-DB shields', () => {
  test(
    'enforces browser pre-auth IP shields and per-user write quotas across IPs',
    testBrowserApiShields,
  );
  test(
    'enforces public token, account email, and MCP quotas with Retry-After headers',
    testOriginalQuotasAndRetryAfter,
  );
  test(
    'enforces strict global D1 windows across edge locations after PoP reset',
    testStrictGlobalD1WindowsAcrossEdgeLocations,
  );
  test(
    'prevents cross-window burn and writes zero rows on denied reservations',
    testNoCrossWindowBurnAndZeroDeniedWrites,
  );
  test(
    'normalizes IPv6 /64 and mapped IPv4, ignores spoofed headers, and fails closed without bindings',
    testIpNormalizationSpoofingAndFailClosedBindings,
  );
  test(
    'blocks floods at pre-DB native shields with zero D1 queries and resets cleanly',
    testPreDbNativeShieldsAndMemoryReset,
  );
  test(
    'enforces OAuth consent and Telegram linking global and burst policies',
    testConsentAndTelegramLinkPolicies,
  );
});
