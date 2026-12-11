import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { afterEach, describe, test } from 'vitest';
import { BotStore } from '../src/server/models/bot.js';
import { approveDirectTelegramLink, isTelegramLinkApproved } from '../src/server/models/linking.js';
import {
  exchangeCodeForTokens,
  findRefreshToken,
  insertAuthorizationCode,
  insertOAuthClient,
  rotateRefreshTokens,
  setOAuthCleanupSamplerForTest,
} from '../src/server/models/oauth.js';
import { prepareSql } from '../src/server/models/orm/client.js';
import {
  RATE_LIMIT_CLEANUP_BATCH,
  reserveD1Limits,
  setRateLimitCleanupSamplerForTest,
} from '../src/server/models/rate-limits.js';
import { ensureUser } from '../src/server/models/users.js';
import {
  type Challenge,
  completeChallengeBatch,
  consumeOwnedChallengeStatement,
  recoveryStatements,
} from '../src/server/use-cases/auth/email-challenges.js';
import { hash } from '../src/server/core/crypto.js';
import { fixture, sqlRow } from './support.js';

describe('SQL batches, bounded cleanup, recovery guards, and D1 rate limits', () => {
  const handles: { close(): void }[] = [];

  afterEach(() => {
    setOAuthCleanupSamplerForTest(null);
    setRateLimitCleanupSamplerForTest(null);
    while (handles.length) {
      handles.pop()?.close();
    }
  });

  function openFixture() {
    const created = fixture();
    handles.push(created.sqlite);
    return created;
  }

  test('prepareSql reuses SQL fragments safely across statements in a batch', async () => {
    const { env, sqlite } = openFixture();
    const guard = sql`EXISTS(SELECT 1 FROM users WHERE id = ${'owner-1'})`;
    await ensureUser(env, 'owner-1', 'en');
    await env.DB.batch([
      prepareSql(
        env,
        sql`
          INSERT INTO events(id, date, time, title, points, user_id)
          SELECT ${'evt-1'}, '2026-12-08', '09:00', ${'First'}, ${5}, ${'owner-1'}
          WHERE ${guard}
        `,
      ),
      prepareSql(
        env,
        sql`
          INSERT INTO events(id, date, time, title, points, user_id)
          SELECT ${'evt-2'}, '2026-12-08', '10:00', ${'Second'}, ${3}, ${'owner-1'}
          WHERE ${guard}
        `,
      ),
    ]);
    const rows = sqlite
      .prepare('SELECT id, title, points FROM events WHERE user_id = ? ORDER BY id')
      .all('owner-1');
    assert.equal(rows.length, 2);
    assert.equal(sqlRow(rows[0]).id, 'evt-1');
    assert.equal(sqlRow(rows[1]).id, 'evt-2');
  });

  test('OAuth bounded cleanup deletes expired rows in batches while preserving unexpired used refresh tokens', async () => {
    const { env, sqlite } = openFixture();
    setOAuthCleanupSamplerForTest(() => true);
    const now = 1_800_000_000;
    await ensureUser(env, 'oauth-user', 'en');
    await insertOAuthClient(env, {
      id: 'cleanup-client',
      name: 'Cleanup Client',
      redirectUris: ['https://client.test/callback'],
      createdAt: now - 1000,
    });
    sqlite
      .prepare(
        'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run(
        'existing-grant',
        'oauth-user',
        'cleanup-client',
        'calendar:read',
        'https://ritm.test/mcp',
        now - 1000,
      );

    // Seed 115 expired tokens (mix of access/refresh and used/unused) and 115 expired codes.
    for (let i = 0; i < 115; i++) {
      sqlite
        .prepare(
          'INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at, used) VALUES(?, ?, ?, ?, ?)',
        )
        .run(
          `expired-tok-${i}`,
          'existing-grant',
          i % 2 === 0 ? 'access' : 'refresh',
          now - 1 - i,
          i % 3 === 0 ? 1 : 0,
        );
      sqlite
        .prepare(
          'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at, used) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          `expired-code-${i}`,
          'oauth-user',
          'cleanup-client',
          'https://client.test/callback',
          'c'.repeat(43),
          'calendar:read',
          'https://ritm.test/mcp',
          now - 1 - i,
          i % 2,
        );
    }

    // Seed an unexpired USED refresh token (must survive for replay detection)
    // and an unexpired active refresh token.
    sqlite
      .prepare(
        'INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at, used) VALUES(?, ?, ?, ?, ?)',
      )
      .run('used-unexpired-refresh', 'existing-grant', 'refresh', now + 3600, 1);
    sqlite
      .prepare(
        'INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at, used) VALUES(?, ?, ?, ?, ?)',
      )
      .run('active-unexpired-refresh', 'existing-grant', 'refresh', now + 3600, 0);

    await insertAuthorizationCode(env, {
      hash: 'active-code',
      userId: 'oauth-user',
      clientId: 'cleanup-client',
      redirectUri: 'https://client.test/callback',
      challenge: 'c'.repeat(43),
      scope: 'calendar:read',
      resource: 'https://ritm.test/mcp',
      expiresAt: now + 300,
    });

    const firstPair = await exchangeCodeForTokens(
      env,
      {
        hash: 'active-code',
        user_id: 'oauth-user',
        client_id: 'cleanup-client',
        redirect_uri: 'https://client.test/callback',
        challenge: 'c'.repeat(43),
        scope: 'calendar:read',
        resource: 'https://ritm.test/mcp',
        expires_at: now + 300,
        used: 0,
      },
      now,
    );
    assert.ok(firstPair);

    // Bounded cleanup removes exactly 100 expired rows per table on the first issuance.
    const remainingExpiredTokens = sqlite
      .prepare('SELECT COUNT(*) AS n FROM oauth_tokens WHERE expires_at <= ?')
      .get(now);
    const remainingExpiredCodes = sqlite
      .prepare('SELECT COUNT(*) AS n FROM oauth_codes WHERE expires_at <= ?')
      .get(now);
    assert.equal(sqlRow(remainingExpiredTokens).n, 15);
    assert.equal(sqlRow(remainingExpiredCodes).n, 15);

    // Unexpired used refresh token MUST remain intact for replay detection.
    const preservedUsed = await findRefreshToken(env, 'used-unexpired-refresh');
    assert.ok(preservedUsed);
    assert.equal(preservedUsed.used, 1);

    // Second issuance (refresh rotation) cleans the remaining 15 expired rows per table.
    const activeRefresh = await findRefreshToken(env, await hash(firstPair.refresh_token));
    assert.ok(activeRefresh);
    const rotated = await rotateRefreshTokens(env, activeRefresh, now);
    assert.ok(rotated);

    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_tokens WHERE expires_at <= ?').get(now),
      ).n,
      0,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_codes WHERE expires_at <= ?').get(now))
        .n,
      0,
    );
    assert.ok(await findRefreshToken(env, 'used-unexpired-refresh'));
    assert.equal(
      (await findRefreshToken(env, await hash(firstPair.refresh_token)))?.used,
      1,
      'Newly rotated refresh token remains stored as used for replay detection',
    );
  });

  test('recovery statements revoke owned and target sessions while honoring legacyOnly guard', async () => {
    const { env, sqlite } = openFixture();
    const now = 1_800_000_000;
    await ensureUser(env, 'victim', 'en');
    await ensureUser(env, 'other', 'en');
    sqlite
      .prepare(
        "INSERT INTO account_emails(user_id, email, password_hash, salt, created_at, verified_at, password_scheme) VALUES(?, ?, ?, ?, ?, ?, 'pbkdf2-hmac-v1')",
      )
      .run('victim', 'victim@example.test', 'old-digest', 'old-salt', now - 100, now - 100);
    sqlite
      .prepare(
        "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, metadata, user_id, purpose, target_user_id) VALUES(?, ?, 'approved', ?, ?, ?, '{}', ?, 'login', NULL)",
      )
      .run('victim-session', 'req-1', now + 600, now + 3600, now, 'victim');
    sqlite
      .prepare(
        "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, metadata, user_id, purpose, target_user_id) VALUES(?, ?, 'pending', ?, ?, ?, '{}', NULL, 'link', ?)",
      )
      .run('victim-pending-link', 'req-2', now + 600, now + 600, now, 'victim');
    sqlite
      .prepare(
        "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, metadata, user_id, purpose, target_user_id) VALUES(?, ?, 'pending', ?, ?, ?, '{}', NULL, 'link', ?)",
      )
      .run('other-pending-link', 'req-3', now + 600, now + 600, now, 'other');
    sqlite
      .prepare(
        'INSERT INTO shortcut_tokens(user_id, token_hash, created_at, last_used_at) VALUES(?, ?, ?, NULL)',
      )
      .run('victim', 'victim-shortcut-hash', now - 10);
    sqlite
      .prepare(
        'INSERT INTO shortcut_tokens(user_id, token_hash, created_at, last_used_at) VALUES(?, ?, ?, NULL)',
      )
      .run('other', 'other-shortcut-hash', now - 10);

    const challenge: Challenge = {
      hash: 'reset-hash-1',
      purpose: 'reset',
      email: 'victim@example.test',
      user_id: 'victim',
      language: 'en',
      expires_at: now + 1800,
      used_at: null,
      password_salt: 'new-salt',
    };
    sqlite
      .prepare(
        'INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at, password_salt) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        challenge.hash,
        challenge.purpose,
        challenge.email,
        challenge.user_id,
        challenge.language,
        challenge.expires_at,
        now,
        challenge.password_salt,
      );

    // legacyOnly=true on an already-upgraded pbkdf2-hmac-v1 account must fail with 410 and zero side effects.
    await assert.rejects(
      completeChallengeBatch(env, [
        ...recoveryStatements(env, challenge, 'victim', 'new-digest', 'new-salt', now, true),
        consumeOwnedChallengeStatement(env, challenge, 'victim', 'new-digest', 'new-salt', now),
      ]),
      { status: 410 },
    );
    assert.equal(sqlite.prepare('SELECT cookie_hash FROM browser_sessions').all().length, 3);
    assert.equal(sqlite.prepare('SELECT user_id FROM shortcut_tokens').all().length, 2);

    // Normal reset revokes both user_id and target_user_id sessions and shortcut tokens for victim, leaving other intact.
    await completeChallengeBatch(env, [
      ...recoveryStatements(env, challenge, 'victim', 'new-digest', 'new-salt', now, false),
      consumeOwnedChallengeStatement(env, challenge, 'victim', 'new-digest', 'new-salt', now),
    ]);
    const surviving = sqlite
      .prepare('SELECT cookie_hash FROM browser_sessions')
      .all()
      .map((row) => sqlRow(row).cookie_hash);
    assert.deepEqual(surviving, ['other-pending-link']);
    const survivingShortcuts = sqlite
      .prepare('SELECT user_id FROM shortcut_tokens')
      .all()
      .map((row) => sqlRow(row).user_id);
    assert.deepEqual(survivingShortcuts, ['other']);
  });

  test('direct Telegram link conflict guard blocks stealing an already linked provider ID', async () => {
    const { env, sqlite } = openFixture();
    const now = Math.floor(Date.now() / 1000);
    await ensureUser(env, 'acct-a', 'en');
    await ensureUser(env, 'acct-b', 'en');
    sqlite
      .prepare(
        "INSERT INTO linked_accounts(provider, provider_id, user_id) VALUES('telegram', ?, ?)",
      )
      .run('555', 'acct-b');
    sqlite
      .prepare(
        "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, telegram_user_id, metadata, purpose, target_user_id) VALUES(?, ?, 'pending', ?, ?, ?, ?, '{}', 'link', ?)",
      )
      .run('link-cookie', 'link-req', now + 600, now + 600, now, '555', 'acct-a');

    await approveDirectTelegramLink(env, 'link-req', 'acct-a', '555');
    assert.equal(await isTelegramLinkApproved(env, '555', 'link-req', 'acct-a'), false);
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT status, user_id FROM browser_sessions WHERE request_hash = ?')
          .get('link-req'),
      ).status,
      'pending',
    );
  });

  test('BotStore preserves monotonic turn flags and escapes LIKE wildcards', async () => {
    const { env, sqlite } = openFixture();
    await ensureUser(env, 'bot-u1', 'en');
    const store = new BotStore(env, 'bot-u1');
    const turn = await store.createOrReadTurn('turn-1', 'chat-1', '100% effort');
    await store.bindTurnToThread(turn, null, 'en');
    assert.equal(
      await store.updateTurnState({
        id: 'turn-1',
        state: [{ role: 'user', content: '100% effort' }],
        reply: 'Saved!',
        delivered: true,
        memorySaved: true,
      }),
      true,
    );
    await store.updateTurnState({
      id: 'turn-1',
      state: [{ role: 'user', content: '100% effort' }],
      delivered: false,
      memorySaved: false,
    });
    const savedTurn = await store.readTurn('turn-1');
    assert.equal(savedTurn?.reply, 'Saved!');
    assert.equal(savedTurn?.delivered, 1);
    assert.equal(savedTurn?.memory_saved, 1);

    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, context, description, user_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('e-percent', '2026-12-08', '09:00', '100% focus', 5, '', '', 'bot-u1');
    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, context, description, user_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('e-plain', '2026-12-08', '10:00', '1000 steps', 5, '', '', 'bot-u1');
    const matches = await store.findActivities({
      from: '2026-12-01',
      to: '2026-12-31',
      query: '100%',
    });
    assert.equal(matches.events.length, 1);
    assert.equal(matches.events[0]?.id, 'e-percent');
  });

  test('atomic D1 rate limits handle concurrency, CTE snapshot boundary, zero-write rejection, cooldowns, and amortized cleanup', async () => {
    const { env, sqlite } = openFixture();
    const baseNow = 1_900_000_000;
    const keyA = 'concurrent-a';
    const keyB = 'concurrent-b';

    // 1. Concurrent multi-key reservations: exact admission count, zero sibling burn.
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        reserveD1Limits(
          env,
          [
            { key: keyA, limit: 10, seconds: 900 },
            { key: keyB, limit: 100, seconds: 3600 },
          ],
          { now: baseNow, cleanup: false },
        ),
      ),
    );
    const allowedCount = results.filter((entry) => entry.allowed).length;
    const deniedResults = results.filter((entry) => !entry.allowed);
    assert.equal(allowedCount, 10);
    assert.equal(deniedResults.length, 15);
    for (const denied of deniedResults) {
      assert.equal(denied.retryAfter, 900);
    }
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(await hash(keyA)))
        .count,
      10,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(await hash(keyB)))
        .count,
      10,
      'Denied concurrent calls never burn sibling window',
    );

    // 2. Exact CTE snapshot boundary: key C at 19/20 + key D at 0/1 must atomically commit BOTH.
    const keyC = 'cte-snapshot-c';
    const keyD = 'cte-snapshot-d';
    const hashC = await hash(keyC);
    const hashD = await hash(keyD);
    sqlite
      .prepare('INSERT INTO request_limits(key, count, reset_at) VALUES(?, ?, ?)')
      .run(hashC, 19, baseNow + 3600);
    const exactBoundary = await reserveD1Limits(
      env,
      [
        { key: keyC, limit: 20, seconds: 3600 },
        { key: keyD, limit: 1, seconds: 60 },
      ],
      { now: baseNow, cleanup: false },
    );
    assert.deepEqual(exactBoundary, { allowed: true });
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count, reset_at FROM request_limits WHERE key=?').get(hashC))
        .count,
      20,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count, reset_at FROM request_limits WHERE key=?').get(hashD))
        .count,
      1,
    );

    // Next attempt at +59s is denied with max retryAfter across exhausted windows and 0 writes.
    const totalChangesBefore = sqlRow(sqlite.prepare('SELECT total_changes() AS n').get()).n;
    const rejectedBoth = await reserveD1Limits(
      env,
      [
        { key: keyC, limit: 20, seconds: 3600 },
        { key: keyD, limit: 1, seconds: 60 },
      ],
      { now: baseNow + 59, cleanup: false },
    );
    assert.deepEqual(rejectedBoth, { allowed: false, retryAfter: 3541 });
    assert.equal(
      sqlRow(sqlite.prepare('SELECT total_changes() AS n').get()).n,
      totalChangesBefore,
      'Rejected D1 reservation executes zero row writes',
    );

    // 3. First-request-anchored fixed window (real 60s email cooldown).
    const cooldownKey = 'cooldown-60';
    const hourKey = 'cooldown-hour';
    assert.deepEqual(
      await reserveD1Limits(
        env,
        [
          { key: cooldownKey, limit: 1, seconds: 60 },
          { key: hourKey, limit: 5, seconds: 3600 },
        ],
        { now: baseNow, cleanup: false },
      ),
      { allowed: true },
    );
    assert.deepEqual(
      await reserveD1Limits(
        env,
        [
          { key: cooldownKey, limit: 1, seconds: 60 },
          { key: hourKey, limit: 5, seconds: 3600 },
        ],
        { now: baseNow + 59, cleanup: false },
      ),
      { allowed: false, retryAfter: 1 },
    );
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(await hash(hourKey)),
      ).count,
      1,
    );
    assert.deepEqual(
      await reserveD1Limits(
        env,
        [
          { key: cooldownKey, limit: 1, seconds: 60 },
          { key: hourKey, limit: 5, seconds: 3600 },
        ],
        { now: baseNow + 60, cleanup: false },
      ),
      { allowed: true },
    );
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT reset_at FROM request_limits WHERE key=?')
          .get(await hash(cooldownKey)),
      ).reset_at,
      baseNow + 120,
    );

    // 4. Deterministic amortized bounded expiry cleanup (no per-check DELETE).
    for (let index = 0; index < RATE_LIMIT_CLEANUP_BATCH + 30; index++) {
      sqlite
        .prepare('INSERT INTO request_limits(key, count, reset_at) VALUES(?, ?, ?)')
        .run(`expired-limit-${index}`, 1, baseNow - 1 - index);
    }
    setRateLimitCleanupSamplerForTest(() => false);
    await reserveD1Limits(env, [{ key: 'cleanup-probe-1', limit: 10, seconds: 60 }], {
      now: baseNow,
    });
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM request_limits WHERE reset_at <= ?').get(baseNow),
      ).n,
      RATE_LIMIT_CLEANUP_BATCH + 30,
      'Sampler=false performs no per-check DELETE',
    );

    setRateLimitCleanupSamplerForTest(() => true);
    await reserveD1Limits(env, [{ key: 'cleanup-probe-2', limit: 10, seconds: 60 }], {
      now: baseNow,
    });
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM request_limits WHERE reset_at <= ?').get(baseNow),
      ).n,
      30,
      'Cleanup deletes at most RATE_LIMIT_CLEANUP_BATCH rows per run',
    );

    await reserveD1Limits(env, [{ key: 'cleanup-probe-3', limit: 10, seconds: 60 }], {
      now: baseNow,
    });
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM request_limits WHERE reset_at <= ?').get(baseNow),
      ).n,
      0,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(hashC)).count,
      20,
      'Active unexpired limit rows survive cleanup',
    );
  });
});
