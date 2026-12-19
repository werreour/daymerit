import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, test } from 'vitest';
import { hash } from '../src/server/core/crypto.js';
import {
  OAUTH_CLEANUP_BATCH,
  exchangeCodeForTokens,
  findAccessTokenGrant,
  findRefreshToken,
  insertAuthorizationCode,
  insertOAuthClient,
  listAccountConnections,
  revokeAccountConnection,
  revokeGrant,
  rotateRefreshTokens,
  setOAuthCleanupSamplerForTest,
} from '../src/server/models/oauth.js';
import {
  SESSION_CLEANUP_BATCH,
  setSessionCleanupSamplerForTest,
} from '../src/server/models/sessions.js';
import { ensureUser } from '../src/server/models/users.js';
import {
  type Challenge,
  consumeOwnedChallengeStatement,
  deliver,
  recoveryStatements,
} from '../src/server/use-cases/auth/email-challenges.js';
import { Calendar } from '../src/server/use-cases/calendar.js';
import {
  connectionsPageSchema,
  decodeConnectionCursor,
  encodeConnectionCursor,
} from '../src/shared/connections-api.js';
import { fixture, issueBrowserSession, passwordRequest, sqlRow, tokenFrom } from './support.js';

const origin = 'https://ritm.test';

function readTotalChanges(sqlite: DatabaseSync): number {
  return Number(sqlRow(sqlite.prepare('SELECT total_changes() AS total').get()).total);
}

async function testOAuthCleanupSamplingAndClaimBranches(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    const now = 1_800_000_000;
    await ensureUser(env, 'oauth-gating', 'en');
    await insertOAuthClient(env, {
      id: 'gating-client',
      name: 'Gating Client',
      redirectUris: ['https://client.test/callback'],
      createdAt: now - 1000,
    });
    sqlite
      .prepare(
        'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('gating-grant', 'oauth-gating', 'gating-client', 'calendar:read', `${origin}/mcp`, now);
    for (let i = 0; i < OAUTH_CLEANUP_BATCH + 15; i++) {
      sqlite
        .prepare('INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at) VALUES(?, ?, ?, ?)')
        .run(`exp-tok-${i}`, 'gating-grant', 'access', now - 10 - i);
      sqlite
        .prepare(
          'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          `exp-code-${i}`,
          'oauth-gating',
          'gating-client',
          'https://client.test/callback',
          'c'.repeat(43),
          'calendar:read',
          `${origin}/mcp`,
          now - 10 - i,
        );
    }
    // Unexpired used refresh token must survive cleanup for replay detection.
    sqlite
      .prepare(
        "INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at, used) VALUES(?, ?, 'refresh', ?, 1)",
      )
      .run('used-refresh', 'gating-grant', now + 3600);
    sqlite
      .prepare(
        "INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at, used) VALUES(?, ?, 'refresh', ?, 0)",
      )
      .run('expired-refresh', 'gating-grant', now - 5);

    await insertAuthorizationCode(env, {
      hash: 'used-code',
      userId: 'oauth-gating',
      clientId: 'gating-client',
      redirectUri: 'https://client.test/callback',
      challenge: 'c'.repeat(43),
      scope: 'calendar:read',
      resource: `${origin}/mcp`,
      expiresAt: now + 300,
    });
    sqlite.prepare('UPDATE oauth_codes SET used = 1 WHERE hash = ?').run('used-code');
    await insertAuthorizationCode(env, {
      hash: 'expired-code-claim',
      userId: 'oauth-gating',
      clientId: 'gating-client',
      redirectUri: 'https://client.test/callback',
      challenge: 'c'.repeat(43),
      scope: 'calendar:read',
      resource: `${origin}/mcp`,
      expiresAt: now - 1,
    });

    const countExpired = () => ({
      tokens: sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_tokens WHERE expires_at <= ?').get(now),
      ).n,
      codes: sqlRow(
        sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_codes WHERE expires_at <= ?').get(now),
      ).n,
    });

    let batchCalls = 0;
    const originalBatch = env.DB.batch.bind(env.DB);
    async function countBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      batchCalls += 1;
      return originalBatch<T>(statements);
    }
    env.DB.batch = countBatch;
    try {
      // Even with sampler=true, replayed and expired claims MUST NEVER run cleanup.
      setOAuthCleanupSamplerForTest(() => true);
      const replayedCode = await exchangeCodeForTokens(
        env,
        {
          hash: 'used-code',
          user_id: 'oauth-gating',
          client_id: 'gating-client',
          redirect_uri: 'https://client.test/callback',
          challenge: 'c'.repeat(43),
          scope: 'calendar:read',
          resource: `${origin}/mcp`,
          expires_at: now + 300,
          used: 1,
        },
        now,
      );
      assert.equal(replayedCode, null);
      assert.equal(batchCalls, 1);

      const expiredCode = await exchangeCodeForTokens(
        env,
        {
          hash: 'expired-code-claim',
          user_id: 'oauth-gating',
          client_id: 'gating-client',
          redirect_uri: 'https://client.test/callback',
          challenge: 'c'.repeat(43),
          scope: 'calendar:read',
          resource: `${origin}/mcp`,
          expires_at: now - 1,
          used: 0,
        },
        now,
      );
      assert.equal(expiredCode, null);
      assert.equal(batchCalls, 2);

      const usedRefreshRow = await findRefreshToken(env, 'used-refresh');
      assert.ok(usedRefreshRow);
      assert.equal(await rotateRefreshTokens(env, usedRefreshRow, now), null);
      assert.equal(batchCalls, 3);

      const expiredRefreshRow = await findRefreshToken(env, 'expired-refresh');
      assert.ok(expiredRefreshRow);
      assert.equal(await rotateRefreshTokens(env, expiredRefreshRow, now), null);
      assert.equal(batchCalls, 4);

      assert.deepEqual(countExpired(), {
        tokens: OAUTH_CLEANUP_BATCH + 16,
        codes: OAUTH_CLEANUP_BATCH + 16,
      });

      // With sampler=false, winning claims skip the post-commit cleanup batch (1 batch only).
      setOAuthCleanupSamplerForTest(() => false);
      await insertAuthorizationCode(env, {
        hash: 'winning-unsampled-code',
        userId: 'oauth-gating',
        clientId: 'gating-client',
        redirectUri: 'https://client.test/callback',
        challenge: 'c'.repeat(43),
        scope: 'calendar:read',
        resource: `${origin}/mcp`,
        expiresAt: now + 300,
      });
      const unsampledPair = await exchangeCodeForTokens(
        env,
        {
          hash: 'winning-unsampled-code',
          user_id: 'oauth-gating',
          client_id: 'gating-client',
          redirect_uri: 'https://client.test/callback',
          challenge: 'c'.repeat(43),
          scope: 'calendar:read',
          resource: `${origin}/mcp`,
          expires_at: now + 300,
          used: 0,
        },
        now,
      );
      assert.ok(unsampledPair);
      assert.equal(batchCalls, 5);
      const unsampledRefresh = await findRefreshToken(env, await hash(unsampledPair.refresh_token));
      assert.ok(unsampledRefresh);
      const unsampledRotated = await rotateRefreshTokens(env, unsampledRefresh, now);
      assert.ok(unsampledRotated);
      assert.equal(batchCalls, 6);
      assert.deepEqual(countExpired(), {
        tokens: OAUTH_CLEANUP_BATCH + 16,
        codes: OAUTH_CLEANUP_BATCH + 16,
      });

      // With sampler=true, winning claims run bounded cleanup (100/run) and preserve used refresh.
      setOAuthCleanupSamplerForTest(() => true);
      const sampledRefresh = await findRefreshToken(
        env,
        await hash(unsampledRotated.refresh_token),
      );
      assert.ok(sampledRefresh);
      const sampledFirst = await rotateRefreshTokens(env, sampledRefresh, now);
      assert.ok(sampledFirst);
      assert.equal(batchCalls, 8);
      assert.deepEqual(countExpired(), { tokens: 16, codes: 16 });
      assert.ok(await findRefreshToken(env, 'used-refresh'));

      const sampledSecondRefresh = await findRefreshToken(
        env,
        await hash(sampledFirst.refresh_token),
      );
      assert.ok(sampledSecondRefresh);
      const sampledSecond = await rotateRefreshTokens(env, sampledSecondRefresh, now);
      assert.ok(sampledSecond);
      assert.equal(batchCalls, 10);
      assert.deepEqual(countExpired(), { tokens: 0, codes: 0 });
      assert.ok(await findRefreshToken(env, 'used-refresh'));
    } finally {
      env.DB.batch = originalBatch;
      setOAuthCleanupSamplerForTest(null);
    }
  } finally {
    sqlite.close();
  }
}

async function testOAuthCleanupFailureDoesNotStrandWinningTokens(): Promise<void> {
  const { env, sqlite, fetch } = fixture();
  try {
    const now = Math.floor(Date.now() / 1000);
    const resource = `${origin}/mcp`;
    await ensureUser(env, 'cleanup-fail-user', 'en');
    await insertOAuthClient(env, {
      id: 'cleanup-fail-client',
      name: 'Cleanup Fail Client',
      redirectUris: ['https://client.test/callback'],
      createdAt: now - 1000,
    });
    await insertAuthorizationCode(env, {
      hash: 'winning-code-cleanup-fail',
      userId: 'cleanup-fail-user',
      clientId: 'cleanup-fail-client',
      redirectUri: 'https://client.test/callback',
      challenge: 'c'.repeat(43),
      scope: 'calendar:read',
      resource,
      expiresAt: now + 300,
    });

    const originalBatch = env.DB.batch.bind(env.DB);
    const originalError = console.error;
    const errors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    let batchNumber = 0;
    async function failCleanupBatches<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      batchNumber += 1;
      // Odd batches are atomic claim+mint; even batches are post-commit cleanup.
      if (batchNumber % 2 === 0) {
        throw new Error('Simulated transient D1 cleanup failure');
      }
      return originalBatch<T>(statements);
    }
    env.DB.batch = failCleanupBatches;
    setOAuthCleanupSamplerForTest(() => true);
    try {
      const pair = await exchangeCodeForTokens(
        env,
        {
          hash: 'winning-code-cleanup-fail',
          user_id: 'cleanup-fail-user',
          client_id: 'cleanup-fail-client',
          redirect_uri: 'https://client.test/callback',
          challenge: 'c'.repeat(43),
          scope: 'calendar:read',
          resource,
          expires_at: now + 300,
          used: 0,
        },
        now,
      );
      assert.ok(pair, 'Winning code exchange must still return tokens when cleanup fails');
      assert.equal(batchNumber, 2);

      // Minted access token must work immediately on MCP and grant lookup.
      assert.deepEqual(
        await findAccessTokenGrant(env, await hash(pair.access_token), now, resource),
        { user_id: 'cleanup-fail-user', scope: 'calendar:read' },
      );
      const mcpResponse = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pair.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      assert.equal(mcpResponse.status, 200);

      // Minted refresh token must also rotate cleanly even when its cleanup fails too.
      const refreshRow = await findRefreshToken(env, await hash(pair.refresh_token));
      assert.ok(refreshRow);
      const rotated = await rotateRefreshTokens(env, refreshRow, now);
      assert.ok(rotated, 'Winning refresh rotation must still return tokens when cleanup fails');
      assert.equal(batchNumber, 4);
      assert.deepEqual(
        await findAccessTokenGrant(env, await hash(rotated.access_token), now, resource),
        { user_id: 'cleanup-fail-user', scope: 'calendar:read' },
      );
      assert.equal(errors.length, 2);
    } finally {
      env.DB.batch = originalBatch;
      console.error = originalError;
      setOAuthCleanupSamplerForTest(null);
    }
  } finally {
    sqlite.close();
  }
}

async function testEmailSignInAndLoginRequestSessionPruning(): Promise<void> {
  const { env, sqlite, emails, fetch, resetRateLimits } = fixture();
  try {
    async function postJson(path: string, data: Record<string, unknown>) {
      const payload = await passwordRequest(env, path, data);
      return fetch(`${origin}${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }

    const email = 'prune-email@example.test';
    const password = 'prune-email-password-123';
    assert.equal((await postJson('/api/auth/register', { email, language: 'en' })).status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    assert.equal((await postJson('/api/auth/email/complete', { token, password })).status, 200);

    const past = Math.floor(Date.now() / 1000) - 3600;
    const future = Math.floor(Date.now() / 1000) + 3600;
    for (let i = 0; i < SESSION_CLEANUP_BATCH + 15; i++) {
      sqlite
        .prepare(
          "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, metadata,user_id,approved_at) SELECT ?, ?, 'approved', ?, ?, ?, '{}',user_id,1 FROM account_emails WHERE email='prune-email@example.test'",
        )
        .run(`expired-sess-${i}`, `expired-req-${i}`, past, past - i, past - 100);
      sqlite
        .prepare(
          "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, metadata) VALUES(?, ?, 'pending', ?, ?, ?, '{}')",
        )
        .run(`expired-pend-${i}`, `expired-pend-req-${i}`, past - i, future, past - 100);
    }

    try {
      // Sampler=false: email sign-in and Telegram login request skip cleanup queries.
      setSessionCleanupSamplerForTest(() => false);
      resetRateLimits();
      assert.equal((await postJson('/api/auth/login', { email, password })).status, 200);
      assert.equal(
        sqlRow(
          sqlite
            .prepare('SELECT COUNT(*) AS n FROM browser_sessions WHERE expires_at <= ?')
            .get(past + 1),
        ).n,
        SESSION_CLEANUP_BATCH + 15,
      );

      // Sampler=true: email sign-in prunes at most 100 expired and 100 pending sessions per run.
      setSessionCleanupSamplerForTest(() => true);
      resetRateLimits();
      assert.equal((await postJson('/api/auth/login', { email, password })).status, 200);
      assert.equal(
        sqlRow(
          sqlite
            .prepare('SELECT COUNT(*) AS n FROM browser_sessions WHERE expires_at <= ?')
            .get(past + 1),
        ).n,
        15,
      );
      assert.equal(
        sqlRow(
          sqlite
            .prepare(
              "SELECT COUNT(*) AS n FROM browser_sessions WHERE status = 'pending' AND pending_until <= ?",
            )
            .get(past + 1),
        ).n,
        15,
      );

      // Second email sign-in drains the remaining 15 expired rows while keeping active sessions.
      resetRateLimits();
      assert.equal((await postJson('/api/auth/login', { email, password })).status, 200);
      assert.equal(
        sqlRow(
          sqlite
            .prepare('SELECT COUNT(*) AS n FROM browser_sessions WHERE expires_at <= ?')
            .get(past + 1),
        ).n,
        0,
      );
      assert.equal(
        sqlRow(
          sqlite
            .prepare(
              "SELECT COUNT(*) AS n FROM browser_sessions WHERE status = 'pending' AND pending_until <= ?",
            )
            .get(past + 1),
        ).n,
        0,
      );

      // POST /api/auth/request runs insert + sampled prunes inside one db.batch call.
      let batchCalls = 0;
      const originalBatch = env.DB.batch.bind(env.DB);
      async function countBatch<T = unknown>(
        statements: D1PreparedStatement[],
      ): Promise<D1Result<T>[]> {
        batchCalls += 1;
        return originalBatch<T>(statements);
      }
      env.DB.batch = countBatch;
      try {
        resetRateLimits();
        const reqResp = await fetch(`${origin}/api/auth/request`, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.equal(reqResp.status, 201);
      } finally {
        env.DB.batch = originalBatch;
      }
      assert.equal(batchCalls, 1, 'createLoginRequest should batch session insert + prunes');
    } finally {
      setSessionCleanupSamplerForTest(null);
    }
  } finally {
    sqlite.close();
  }
}

async function testEmailChallengeDeliverBatchesCoveringPrune(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    const past = Math.floor(Date.now() / 1000) - 600;
    const future = Math.floor(Date.now() / 1000) + 1800;
    for (let i = 0; i < 115; i++) {
      sqlite
        .prepare(
          "INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at) VALUES(?, 'reset', ?, NULL, 'en', ?, ?)",
        )
        .run(`exp-ch-${i}`, `old${i}@example.test`, past - i, past - 1000);
    }
    sqlite
      .prepare(
        "INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at) VALUES(?, 'reset', ?, NULL, 'en', ?, ?)",
      )
      .run('active-ch', 'active@example.test', future, past);

    await deliver(
      new Request(`${origin}/api/auth/forgot-password`),
      env,
      'fresh@example.test',
      'reset',
      'en',
      null,
    );
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT COUNT(*) AS n FROM email_challenges WHERE expires_at <= ?')
          .get(past + 1),
      ).n,
      15,
    );
    assert.ok(sqlite.prepare('SELECT hash FROM email_challenges WHERE hash=?').get('active-ch'));
  } finally {
    sqlite.close();
  }
}

async function testRevokedGrantsBoundingAndZeroRewrites(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    const now = 1_800_000_000;
    await ensureUser(env, 'grants-u1', 'en');
    sqlite
      .prepare(
        "INSERT INTO account_emails(user_id, email, password_hash, salt, created_at, verified_at, password_scheme) VALUES(?, ?, ?, ?, ?, ?, 'pbkdf2-hmac-v1')",
      )
      .run('grants-u1', 'grants@example.test', 'old-dig', 'old-slt', now - 100, now - 100);
    await insertOAuthClient(env, {
      id: 'grants-client',
      name: 'Grants Client',
      redirectUris: ['https://client.test/cb'],
      createdAt: now - 1000,
    });
    for (let i = 0; i < 50; i++) {
      sqlite
        .prepare(
          'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at, revoked) VALUES(?, ?, ?, ?, ?, ?, 1)',
        )
        .run(
          `revoked-${i}`,
          'grants-u1',
          'grants-client',
          'calendar:read',
          `${origin}/mcp`,
          now + i,
        );
    }
    for (let i = 0; i < 110; i++) {
      sqlite
        .prepare(
          'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at, revoked) VALUES(?, ?, ?, ?, ?, ?, 0)',
        )
        .run(
          `active-${String(i).padStart(3, '0')}`,
          'grants-u1',
          'grants-client',
          'calendar:read',
          `${origin}/mcp`,
          now + 1000 + i,
        );
    }

    const page1 = await listAccountConnections(env, 'grants-u1');
    assert.equal(
      page1.connections.length,
      100,
      'listAccountConnections page 1 must be capped at 100',
    );
    assert.equal(page1.connections[0]?.id, 'active-109');
    assert.equal(page1.connections.at(-1)?.id, 'active-010');
    assert.ok(page1.connections.every((row) => row.id.startsWith('active-')));
    assert.ok(page1.nextCursor);
    const page2Cursor = decodeConnectionCursor(page1.nextCursor);
    assert.ok(page2Cursor);
    const page2 = await listAccountConnections(env, 'grants-u1', { cursor: page2Cursor });
    assert.equal(page2.connections.length, 10);
    assert.equal(page2.connections[0]?.id, 'active-009');
    assert.equal(page2.connections.at(-1)?.id, 'active-000');
    assert.equal(page2.nextCursor, null);

    // Re-revoking an already-revoked grant performs zero writes.
    const beforeReRevoke = readTotalChanges(sqlite);
    await revokeGrant(env, 'revoked-0');
    await revokeAccountConnection(env, 'revoked-1', 'grants-u1');
    assert.equal(readTotalChanges(sqlite) - beforeReRevoke, 0);

    // Keep 2 active grants and 50 revoked grants + 5 used codes + 1 unused code for recovery check.
    sqlite
      .prepare(
        "UPDATE oauth_grants SET revoked = 1 WHERE user_id = 'grants-u1' AND id NOT IN ('active-000', 'active-001')",
      )
      .run();
    for (let i = 0; i < 5; i++) {
      sqlite
        .prepare(
          'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at, used) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1)',
        )
        .run(
          `used-code-${i}`,
          'grants-u1',
          'grants-client',
          'https://client.test/cb',
          'c'.repeat(43),
          'calendar:read',
          `${origin}/mcp`,
          now + 300,
        );
    }
    sqlite
      .prepare(
        'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at, used) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 0)',
      )
      .run(
        'fresh-code',
        'grants-u1',
        'grants-client',
        'https://client.test/cb',
        'c'.repeat(43),
        'calendar:read',
        `${origin}/mcp`,
        now + 300,
      );
    const challenge: Challenge = {
      hash: 'recovery-check-hash',
      purpose: 'reset',
      email: 'grants@example.test',
      user_id: 'grants-u1',
      language: 'en',
      expires_at: now + 1800,
      used_at: null,
      password_salt: 'new-slt',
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

    const beforeRecovery = readTotalChanges(sqlite);
    await env.DB.batch([
      ...recoveryStatements(env, challenge, 'grants-u1', 'new-dig', 'new-slt', now, false),
      consumeOwnedChallengeStatement(env, challenge, 'grants-u1', 'new-dig', 'new-slt', now),
    ]);
    // Exact writes: 1 account_emails + 2 active grants + 1 unused code + 1 challenge consume = 5.
    assert.equal(
      readTotalChanges(sqlite) - beforeRecovery,
      5,
      'recoveryStatements must not rewrite already-revoked grants or already-used codes',
    );
  } finally {
    sqlite.close();
  }
}

async function testFindAccessTokenGrantEnforcesUserAndVerificationInOneQuery(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    const now = 1_800_000_000;
    const resource = `${origin}/mcp`;
    await ensureUser(env, 'tg-only', 'en');
    await ensureUser(env, 'verified-user', 'en');
    await ensureUser(env, 'unverified-user', 'en');
    await ensureUser(env, 'deleted-user', 'en');
    sqlite
      .prepare(
        'INSERT INTO account_emails(user_id, email, password_hash, salt, created_at, verified_at) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('verified-user', 'v@example.test', 'h', 's', now, now);
    sqlite
      .prepare(
        'INSERT INTO account_emails(user_id, email, password_hash, salt, created_at, verified_at) VALUES(?, ?, ?, ?, ?, NULL)',
      )
      .run('unverified-user', 'u@example.test', 'h', 's', now);

    for (const userId of ['tg-only', 'verified-user', 'unverified-user', 'deleted-user']) {
      sqlite
        .prepare(
          'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at) VALUES(?, ?, ?, ?, ?, ?)',
        )
        .run(`grant-${userId}`, userId, 'c1', 'calendar:read', resource, now);
      sqlite
        .prepare(
          "INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at) VALUES(?, ?, 'access', ?)",
        )
        .run(await hash(`tok-${userId}`), `grant-${userId}`, now + 3600);
    }
    sqlite.prepare('DELETE FROM users WHERE id = ?').run('deleted-user');

    assert.deepEqual(await findAccessTokenGrant(env, await hash('tok-tg-only'), now, resource), {
      user_id: 'tg-only',
      scope: 'calendar:read',
    });
    assert.deepEqual(
      await findAccessTokenGrant(env, await hash('tok-verified-user'), now, resource),
      {
        user_id: 'verified-user',
        scope: 'calendar:read',
      },
    );
    assert.equal(
      await findAccessTokenGrant(env, await hash('tok-unverified-user'), now, resource),
      null,
    );
    assert.equal(
      await findAccessTokenGrant(env, await hash('tok-deleted-user'), now, resource),
      null,
    );
  } finally {
    sqlite.close();
  }
}

async function testConnectionsKeysetPaginationEndToEnd(): Promise<void> {
  const { env, sqlite, fetch } = fixture();
  try {
    const now = 1_800_000_000;
    const ownerCookie = await issueBrowserSession(env, 'conn-owner');
    await ensureUser(env, 'conn-other', 'en');
    await insertOAuthClient(env, {
      id: 'conn-client',
      name: 'Assistant Client',
      redirectUris: ['https://client.test/cb'],
      createdAt: now - 1000,
    });
    const insertGrant = sqlite.prepare(
      'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at, revoked) VALUES(?, ?, ?, ?, ?, ?, ?)',
    );
    // Seed 125 active grants including a 15-row cluster with identical created_at timestamps.
    const expectedOrder: { id: string; created_at: number; scope: string }[] = [];
    for (let i = 0; i < 125; i++) {
      const id = `grant-${String(i).padStart(3, '0')}`;
      const createdAt = i >= 50 && i < 65 ? now + 500 : now + i;
      const scope = i % 2 === 0 ? 'calendar:read' : 'calendar:read calendar:write';
      insertGrant.run(id, 'conn-owner', 'conn-client', scope, `${origin}/mcp`, createdAt, 0);
      expectedOrder.push({ id, created_at: createdAt, scope });
    }
    expectedOrder.sort((a, b) =>
      b.created_at !== a.created_at ? b.created_at - a.created_at : b.id.localeCompare(a.id),
    );
    // Seed revoked grants and another user's active grants (must never appear).
    for (let i = 0; i < 20; i++) {
      insertGrant.run(
        `rev-${i}`,
        'conn-owner',
        'conn-client',
        'calendar:read',
        `${origin}/mcp`,
        now + 900 + i,
        1,
      );
    }
    for (let i = 0; i < 5; i++) {
      insertGrant.run(
        `other-${i}`,
        'conn-other',
        'conn-client',
        'calendar:read',
        `${origin}/mcp`,
        now + 900 + i,
        0,
      );
    }

    const getConnections = (query = '') =>
      fetch(`${origin}/api/oauth/connections${query}`, {
        headers: { Origin: origin, Cookie: ownerCookie },
      });

    // Default limit=100 pagination across 2 pages returns all 125 grants with scopes and created_at.
    const resp1 = await getConnections();
    assert.equal(resp1.status, 200);
    const page1 = connectionsPageSchema.parse(await resp1.json());
    assert.equal(page1.connections.length, 100);
    assert.ok(page1.nextCursor);
    const resp2 = await getConnections(`?cursor=${encodeURIComponent(page1.nextCursor)}`);
    assert.equal(resp2.status, 200);
    const page2 = connectionsPageSchema.parse(await resp2.json());
    assert.equal(page2.connections.length, 25);
    assert.equal(page2.nextCursor, null);
    const allDefault = [...page1.connections, ...page2.connections];
    assert.deepEqual(
      allDefault.map((item) => ({ id: item.id, created_at: item.created_at, scope: item.scope })),
      expectedOrder,
    );

    // Smaller page limit (30) walks all 125 rows with zero duplicates or skips across same-timestamp ties.
    const walked: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const qs = new URLSearchParams({ limit: '30' });
      if (cursor) {
        qs.set('cursor', cursor);
      }
      const resp = await getConnections(`?${qs.toString()}`);
      assert.equal(resp.status, 200);
      const parsed = connectionsPageSchema.parse(await resp.json());
      walked.push(...parsed.connections.map((item) => item.id));
      cursor = parsed.nextCursor;
      pages += 1;
    } while (cursor);
    assert.equal(pages, 5);
    assert.deepEqual(
      walked,
      expectedOrder.map((item) => item.id),
    );

    // Cursor validation and rejection of offset, out-of-range limits, non-canonical cursors, and owner selectors.
    const validCursor = encodeConnectionCursor({ created_at: now + 500, id: 'grant-055' });
    assert.deepEqual(decodeConnectionCursor(validCursor), {
      created_at: now + 500,
      id: 'grant-055',
    });
    const nonCanonical = btoa('{"c": 1800000500, "i": "grant-055"}')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    assert.equal(decodeConnectionCursor(nonCanonical), null);
    for (const badQuery of [
      '?offset=0',
      '?limit=0',
      '?limit=101',
      '?limit=abc',
      '?limit=10&limit=20',
      '?limit=0x10',
      '?limit=9007199254740992',
      '?typo=1',
      '?__proto__=x',
      '?cursor=not-valid',
      `?cursor=${encodeURIComponent(nonCanonical)}`,
      '?userId=conn-other',
      '?user_id=conn-other',
      '?accountId=conn-other',
      '?ownerId=conn-other',
      '?tenantId=conn-other',
    ]) {
      const badResp = await getConnections(badQuery);
      assert.equal(badResp.status, 400, `Expected 400 for ${badQuery}`);
    }
  } finally {
    sqlite.close();
  }
}

async function testCreateActivityRejectsDeletedUserWithoutGhostSideEffects(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'ghost-u1', 'en');
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id = ?').run('ghost-u1');
    sqlite.prepare('DELETE FROM user_revisions WHERE user_id = ?').run('ghost-u1');
    sqlite.prepare('DELETE FROM users WHERE id = ?').run('ghost-u1');

    const calendar = new Calendar(env, 'ghost-u1');
    await assert.rejects(
      calendar.createActivity({
        id: 'ghost-evt',
        date: '2026-12-09',
        time: '10:00',
        title: 'Must not insert',
        points: 5,
        context: '',
        description: '',
      }),
      { status: 403 },
    );
    assert.equal(
      sqlite.prepare('SELECT id FROM events WHERE user_id = ?').all('ghost-u1').length,
      0,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id = ?').all('ghost-u1').length,
      0,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_daily_summaries WHERE user_id = ?').all('ghost-u1')
        .length,
      0,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_monthly_summaries WHERE user_id = ?').all('ghost-u1')
        .length,
      0,
    );
  } finally {
    sqlite.close();
  }
}

async function testMigration0016PreservesData(): Promise<void> {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const migrations = readdirSync('migrations')
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const name of migrations.filter((name) => name < '0016')) {
      sqlite.exec(await readFile(`migrations/${name}`, 'utf8'));
    }
    sqlite
      .prepare(
        'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at, revoked) VALUES(?, ?, ?, ?, ?, ?, ?)',
      )
      .run('g1', 'u1', 'c1', 'calendar:read', `${origin}/mcp`, 100, 0);
    sqlite
      .prepare(
        "INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at) VALUES(?, ?, 'access', ?)",
      )
      .run('t1', 'g1', 9999);
    sqlite
      .prepare(
        "INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at) VALUES(?, 'reset', ?, ?, 'en', ?, ?)",
      )
      .run('ch1', 'a@b.test', 'u1', 9999, 100);
    sqlite
      .prepare(
        "INSERT INTO telegram_deliveries(update_id, status, attempts, lease_until, updated_at) VALUES(?, 'done', 1, 0, 100)",
      )
      .run(42);

    for (const name of migrations.filter((name) => name >= '0016')) {
      sqlite.exec(await readFile(`migrations/${name}`, 'utf8'));
    }

    assert.equal(sqlRow(sqlite.prepare('SELECT id FROM oauth_grants').get()).id, 'g1');
    assert.equal(sqlRow(sqlite.prepare('SELECT hash FROM oauth_tokens').get()).hash, 't1');
    assert.equal(sqlRow(sqlite.prepare('SELECT hash FROM email_challenges').get()).hash, 'ch1');
    assert.equal(
      sqlRow(sqlite.prepare('SELECT update_id FROM telegram_deliveries').get()).update_id,
      42,
    );
    const indexes = new Set(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((row) => String(sqlRow(row).name)),
    );
    assert.equal(indexes.has('oauth_grants_user_revoked_created_id'), true);
    assert.equal(indexes.has('bot_threads_user_chat_order'), true);
    assert.equal(indexes.has('telegram_deliveries_settled_expiry'), true);
    assert.equal(indexes.has('email_challenges_email'), true);
    assert.equal(indexes.has('email_challenges_user'), true);
    assert.equal(indexes.has('oauth_tokens_grant'), true);
    assert.equal(indexes.has('bot_operations_user'), true);
    assert.equal(indexes.has('oauth_grants_user'), false);
    assert.equal(indexes.has('oauth_grants_user_revoked_created'), false);
    assert.equal(indexes.has('bot_threads_user_chat'), false);
    assert.equal(indexes.has('email_challenges_identity'), false);
    assert.equal(indexes.has('telegram_deliveries_updated'), false);
  } finally {
    sqlite.close();
  }
}

describe('DB cost, bounded cleanup, connection paging, and migration preservation', () => {
  afterEach(() => {
    setOAuthCleanupSamplerForTest(null);
    setSessionCleanupSamplerForTest(null);
  });

  test(
    'gates OAuth cleanup sampling and claim branches while preserving used refresh tokens',
    testOAuthCleanupSamplingAndClaimBranches,
  );
  test(
    'keeps winning OAuth tokens valid when post-commit cleanup fails',
    testOAuthCleanupFailureDoesNotStrandWinningTokens,
  );
  test(
    'prunes expired and pending sessions on email sign-in and batches login request prunes',
    testEmailSignInAndLoginRequestSessionPruning,
  );
  test(
    'batches covering prune of expired email challenges during delivery',
    testEmailChallengeDeliverBatchesCoveringPrune,
  );
  test(
    'caps connection listing and avoids rewriting already-revoked grants or used codes',
    testRevokedGrantsBoundingAndZeroRewrites,
  );
  test(
    'paginates active OAuth connections end-to-end with keyset cursors and strict validation',
    testConnectionsKeysetPaginationEndToEnd,
  );
  test(
    'rejects activity creation for deleted users without ghost side effects',
    testCreateActivityRejectsDeletedUserWithoutGhostSideEffects,
  );
  test(
    'checks access token grant, user existence, and email verification in one query',
    testFindAccessTokenGrantEnforcesUserAndVerificationInOneQuery,
  );
  test(
    'preserves existing data and swaps indexes cleanly across migrations 0016+',
    testMigration0016PreservesData,
  );
});
