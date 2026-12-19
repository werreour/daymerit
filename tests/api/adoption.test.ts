import { expectReply, replies } from '../helpers/replies.js';
import { confirmBotMerge } from '../auth-harness.js';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { pkceS256Challenge } from '../../src/server/use-cases/oauth/validation.js';
import { sqlRow, tokenFrom } from '../support.js';

import { createHarness } from '../auth-harness.js';
const origin = 'https://ritm.test';
async function approveOAuthCode(
  request: ReturnType<typeof createHarness>['request'],
  sessionCookie: string,
  consentParams: Record<string, string>,
): Promise<string> {
  const consent = await request('/api/oauth/consent', {
    method: 'POST',
    cookie: sessionCookie,
    data: consentParams,
  });
  assert.equal(consent.status, 200);
  const code =
    new URL((await expectReply(consent, replies.redirect)).redirect).searchParams.get('code') ?? '';
  assert.ok(code);
  return code;
}

async function testRepeatedEmptyAccountAdoptionApprovalIsIdempotent(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    const chat = await acceptBotRegistration(env, '401', 'en');
    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('tg-existing-event', '2026-12-08', '11:00', 'Existing Telegram event', 6, chat.id);

    const { sessionCookie, user: emptyUser } = await registerEmailAccount(
      'adopt-retry@example.test',
      'adopt-retry-password-123',
    );
    // Missing user_rubrics row on an empty account must still be adoptable.
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(emptyUser.id);

    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);

    assert.equal((await inspectTelegramAuth(env, challenge, '401')).status, 'pending');
    assert.match(await confirmBotMerge(env, '401'), /Connected/);
    assert.equal((await decideTelegramAuth(env, challenge, '401', 'approve')).status, 'approved');
    await assert.rejects(decideTelegramAuth(env, challenge, '402', 'approve'), { status: 409 });
    await assert.rejects(decideTelegramAuth(env, challenge, '401', 'deny'), { status: 409 });

    const profile = await expectReply(
      await request('/api/profile', { cookie: sessionCookie }),
      replies.profile,
    );
    assert.equal(profile.id, chat.id);
    assert.equal(profile.email, 'adopt-retry@example.test');
    assert.equal(profile.telegram?.id, '401');
    const events = await expectReply(
      await request('/api/events', { cookie: sessionCookie }),
      replies.events,
    );
    assert.ok(events.events.some((event) => event.id === 'tg-existing-event'));
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionCleansPreAdoptionStateAndOrphans(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, form, registerEmailAccount } =
    createHarness();
  try {
    const chat = await acceptBotRegistration(env, '403', 'en');
    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('tg-owner-403-event', '2026-12-08', '09:00', 'Populated Telegram event', 7, chat.id);

    const { sessionCookie, user: emptyUser } = await registerEmailAccount(
      'adopt-clean@example.test',
      'adopt-clean-password-123',
    );

    // Pre-adoption OAuth consent code on the empty account (no grant created yet).
    const registered = await request('/oauth/register', {
      method: 'POST',
      data: {
        client_name: 'Adoption OAuth Client',
        redirect_uris: ['https://client.test/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    assert.equal(registered.status, 201);
    const client = await expectReply(registered, replies.oauthClient, 201);
    const verifier = 'a'.repeat(43);
    const pkce = await pkceS256Challenge(verifier);
    const preAdoptionCode = await approveOAuthCode(request, sessionCookie, {
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      response_type: 'code',
      code_challenge: pkce,
      code_challenge_method: 'S256',
      scope: 'calendar:read',
      state: 'adopt-state',
      resource: `${origin}/mcp`,
      decision: 'approve',
    });

    // Pre-adoption active email challenge on the empty account.
    resetRateLimits();
    const forgot = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email: 'adopt-clean@example.test', language: 'en' },
    });
    assert.equal(forgot.status, 202);
    const preAdoptionResetToken = tokenFrom(emails.at(-1)?.text ?? '');

    // Two pending link challenges on the same empty account: primary + sibling.
    const primaryLink = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(primaryLink.status, 200);
    const primaryChallenge = (await expectReply(primaryLink, replies.challenge)).challenge;

    const siblingLink = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(siblingLink.status, 200);
    const siblingChallenge = (await expectReply(siblingLink, replies.challenge)).challenge;

    assert.equal((await inspectTelegramAuth(env, primaryChallenge, '403')).status, 'pending');
    assert.equal((await inspectTelegramAuth(env, siblingChallenge, '404')).status, 'pending');
    assert.match(await confirmBotMerge(env, '403'), /Connected/);
    // Idempotent retry of primary approval keeps working.
    assert.equal(
      (await decideTelegramAuth(env, primaryChallenge, '403', 'approve')).status,
      'approved',
    );

    // Link receipt survives for status polling; sibling pending link is deleted.
    const primaryStatus = await request(
      `/api/account/telegram/status?challenge=${primaryChallenge}`,
      { cookie: sessionCookie },
    );
    assert.equal(primaryStatus.status, 200);
    assert.equal((await expectReply(primaryStatus, replies.status)).status, 'approved');

    const siblingStatus = await request(
      `/api/account/telegram/status?challenge=${siblingChallenge}`,
      { cookie: sessionCookie },
    );
    assert.equal(siblingStatus.status, 200);
    assert.equal((await expectReply(siblingStatus, replies.status)).status, 'expired');
    await assert.rejects(decideTelegramAuth(env, siblingChallenge, '404', 'approve'), {
      status: 410,
    });

    // Pre-adoption OAuth code is invalidated and cannot mint tokens on the dead account.
    assert.equal(
      sqlite.prepare('SELECT hash FROM oauth_codes WHERE hash=?').get(await hash(preAdoptionCode)),
      undefined,
    );
    const exchanged = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: preAdoptionCode,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(exchanged.status, 400);
    assert.equal((await expectReply(exchanged, replies.error, 400)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT id FROM oauth_grants').all().length, 0);

    // Pre-adoption email challenge is invalidated and cannot be completed.
    assert.equal(
      sqlite
        .prepare('SELECT hash FROM email_challenges WHERE hash=?')
        .get(await hash(preAdoptionResetToken)),
      undefined,
    );
    const resetComplete = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: preAdoptionResetToken, password: 'should-fail-password-123' },
    });
    assert.equal(resetComplete.status, 410);

    // Orphan empty account rows are cleanly removed while canonical owner rows remain intact.
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(emptyUser.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(emptyUser.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(emptyUser.id),
      undefined,
    );
    const ownerProfile = await expectReply(
      await request('/api/profile', { cookie: sessionCookie }),
      replies.profile,
    );
    assert.equal(ownerProfile.id, chat.id);
    assert.equal(ownerProfile.email, 'adopt-clean@example.test');
    assert.equal(ownerProfile.telegram?.id, '403');
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionPreservesUserForHistoricalRevokedGrant(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    const chat = await acceptBotRegistration(env, '405', 'en');
    const { sessionCookie, user: emptyUser } = await registerEmailAccount(
      'adopt-history@example.test',
      'adopt-history-password-123',
    );
    const now = Date.now();
    sqlite
      .prepare('INSERT INTO oauth_clients(id, name, redirect_uris, created_at) VALUES(?, ?, ?, ?)')
      .run('hist-client', 'Historical Client', '["https://client.test/cb"]', now);
    sqlite
      .prepare(
        'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at, revoked) VALUES(?, ?, ?, ?, ?, ?, 1)',
      )
      .run(
        'revoked-hist-grant',
        emptyUser.id,
        'hist-client',
        'calendar:read',
        `${origin}/mcp`,
        now,
      );
    sqlite
      .prepare(
        'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'hist-unused-code',
        emptyUser.id,
        'hist-client',
        'https://client.test/cb',
        'c'.repeat(43),
        'calendar:read',
        `${origin}/mcp`,
        now + 300,
      );

    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, '405')).status, 'pending');
    assert.match(await confirmBotMerge(env, '405'), /Connected/);

    // Adoption succeeds and burns unused codes, while keeping the historical user row for FK integrity.
    const profile = await expectReply(
      await request('/api/profile', { cookie: sessionCookie }),
      replies.profile,
    );
    assert.equal(profile.id, chat.id);
    assert.equal(profile.email, 'adopt-history@example.test');
    assert.equal(
      sqlite.prepare('SELECT hash FROM oauth_codes WHERE hash=?').get('hist-unused-code'),
      undefined,
    );
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(emptyUser.id));
    assert.ok(sqlite.prepare('SELECT id FROM oauth_grants WHERE id=?').get('revoked-hist-grant'));
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionToctouProtectsPopulatedAccount(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await acceptBotRegistration(env, '406', 'en');
    const { sessionCookie, user: racedUser } = await registerEmailAccount(
      'adopt-toctou@example.test',
      'adopt-toctou-password-123',
    );
    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, '406')).status, 'pending');

    // Populate the account after eligibility is checked, just before commit.
    const originalBatch = env.DB.batch.bind(env.DB);
    let injected = false;
    async function raceBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      env.DB.batch = originalBatch;
      injected = true;
      sqlite
        .prepare(
          'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
        )
        .run('raced-event', '2026-12-08', '15:00', 'Populated mid-race', 5, racedUser.id);
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceBatch;
    try {
      assert.match(await confirmBotMerge(env, '406'), /expired/);
    } finally {
      env.DB.batch = originalBatch;
    }

    assert.equal(injected, true);
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(racedUser.id));
    assert.ok(sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(racedUser.id));
    assert.ok(sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(racedUser.id));
    const emailRow = sqlRow(
      sqlite
        .prepare('SELECT user_id FROM account_emails WHERE email=?')
        .get('adopt-toctou@example.test'),
    );
    assert.equal(emailRow.user_id, racedUser.id);
    const events = await expectReply(
      await request('/api/events', { cookie: sessionCookie }),
      replies.events,
    );
    assert.ok(events.events.some((event) => event.id === 'raced-event'));
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionToctouProtectsCustomizedRubric(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await acceptBotRegistration(env, '407', 'en');
    const { sessionCookie, user: rubricUser } = await registerEmailAccount(
      'adopt-rubric-v2@example.test',
      'adopt-rubric-password-123',
    );
    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, '407')).status, 'pending');

    // Simulate a rubric edit (version -> 2) arriving between canAdoptEmptyAccount and the atomic batch.
    const originalBatch = env.DB.batch.bind(env.DB);
    async function raceRubricBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      env.DB.batch = originalBatch;
      sqlite.prepare('UPDATE user_rubrics SET version = 2 WHERE user_id = ?').run(rubricUser.id);
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceRubricBatch;
    try {
      assert.match(await confirmBotMerge(env, '407'), /expired/);
    } finally {
      env.DB.batch = originalBatch;
    }

    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(rubricUser.id));
    assert.equal(
      sqlRow(sqlite.prepare('SELECT version FROM user_rubrics WHERE user_id=?').get(rubricUser.id))
        .version,
      2,
    );
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionProtectsCustomPointTarget(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await acceptBotRegistration(env, '408', 'en');
    const { sessionCookie: preflightCookie, user: preflightUser } = await registerEmailAccount(
      'adopt-target-preflight@example.test',
      'adopt-target-password-123',
    );
    const savedTarget = await request('/api/profile', {
      method: 'PATCH',
      cookie: preflightCookie,
      data: { target: { period: 'day', points: 20 } },
    });
    assert.equal(savedTarget.status, 200);
    const preflightLink = await request('/api/account/telegram', {
      method: 'POST',
      cookie: preflightCookie,
      data: {},
    });
    assert.equal(preflightLink.status, 200);
    const { challenge: preflightChallenge } = await expectReply(preflightLink, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, preflightChallenge, '408')).status, 'pending');
    await assert.rejects(decideTelegramAuth(env, preflightChallenge, '408', 'approve'), {
      status: 409,
    });
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(preflightUser.id));
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT user_id FROM account_emails WHERE email=?')
          .get('adopt-target-preflight@example.test'),
      ).user_id,
      preflightUser.id,
    );
    const preflightTarget = sqlRow(
      sqlite
        .prepare(
          'SELECT target_period as period, target_hundredths/100.0 as points FROM users WHERE id=?',
        )
        .get(preflightUser.id),
    );
    assert.equal(preflightTarget.period, 'day');
    assert.equal(preflightTarget.points, 20);

    await acceptBotRegistration(env, '409', 'en');
    const { sessionCookie: racedCookie, user: racedUser } = await registerEmailAccount(
      'adopt-target-toctou@example.test',
      'adopt-target-toctou-password-123',
    );
    const racedLink = await request('/api/account/telegram', {
      method: 'POST',
      cookie: racedCookie,
      data: {},
    });
    assert.equal(racedLink.status, 200);
    const { challenge: racedChallenge } = await expectReply(racedLink, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, racedChallenge, '409')).status, 'pending');

    // Simulate a custom target save arriving between canAdoptEmptyAccount and the atomic batch.
    const originalBatch = env.DB.batch.bind(env.DB);
    async function raceTargetBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      env.DB.batch = originalBatch;
      sqlite
        .prepare('UPDATE users SET target_period=?,target_hundredths=? WHERE id=?')
        .run('week', 10500, racedUser.id);
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceTargetBatch;
    try {
      assert.match(await confirmBotMerge(env, '409'), /expired/);
    } finally {
      env.DB.batch = originalBatch;
    }

    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(racedUser.id));
    assert.ok(sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(racedUser.id));
    assert.ok(sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(racedUser.id));
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT user_id FROM account_emails WHERE email=?')
          .get('adopt-target-toctou@example.test'),
      ).user_id,
      racedUser.id,
    );
    const racedTarget = sqlRow(
      sqlite
        .prepare(
          'SELECT target_period as period, target_hundredths/100.0 as points FROM users WHERE id=?',
        )
        .get(racedUser.id),
    );
    assert.equal(racedTarget.period, 'week');
    assert.equal(racedTarget.points, 105);
  } finally {
    sqlite.close();
  }
}

describe('authentication concurrency and race regressions', () => {
  test(
    'treats repeated empty-account adoption approval as idempotent',
    testRepeatedEmptyAccountAdoptionApprovalIsIdempotent,
  );
  test(
    'cleans pre-adoption state and orphans during empty-account adoption',
    testEmptyAccountAdoptionCleansPreAdoptionStateAndOrphans,
  );
  test(
    'preserves user row when historical revoked OAuth grant references it during adoption',
    testEmptyAccountAdoptionPreservesUserForHistoricalRevokedGrant,
  );
  test(
    'protects populated account from empty-account adoption TOCTOU race',
    testEmptyAccountAdoptionToctouProtectsPopulatedAccount,
  );
  test(
    'protects customized rubric from empty-account adoption TOCTOU race',
    testEmptyAccountAdoptionToctouProtectsCustomizedRubric,
  );
  test(
    'protects custom point target during empty-account adoption preflight and TOCTOU race',
    testEmptyAccountAdoptionProtectsCustomPointTarget,
  );
});
