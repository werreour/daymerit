import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { ensureUser } from '../helpers/accounts.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { cookie, fixture, passwordRequest, sqlRow, tokenFrom } from '../support.js';

import { createHarness, interceptNextBatch } from '../auth-harness.js';
const origin = 'https://ritm.test';
async function testMovedVerifyChallengeHasNoSideEffects(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, rawPost, registerEmailAccount } =
    createHarness();
  try {
    const email = 'verify-race@example.test';
    const password = 'verify-race-password-123';
    const { user } = await registerEmailAccount(email, password);
    sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE user_id=?').run(user.id);
    await ensureUser(env, '501');

    resetRateLimits();
    const resend = await request('/api/auth/resend', {
      method: 'POST',
      data: { email, language: 'en' },
    });
    assert.equal(resend.status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    const payload = await passwordRequest(env, '/api/auth/email/complete', { token, password });

    const restoreBatch = interceptNextBatch(env, () => {
      sqlite.prepare('UPDATE account_emails SET user_id=? WHERE email=?').run('501', email);
    });
    let raced: Response;
    let intercepted = false;
    try {
      raced = await rawPost('/api/auth/email/complete', payload);
    } finally {
      intercepted = restoreBatch();
    }

    assert.equal(intercepted, true);
    assert.equal(raced.status, 410);
    assert.equal(raced.headers.get('Set-Cookie'), null);
    const challengeRow = sqlRow(
      sqlite.prepare('SELECT used_at FROM email_challenges WHERE hash=?').get(await hash(token)),
    );
    assert.equal(challengeRow.used_at, null);
    const accountRow = sqlRow(
      sqlite.prepare('SELECT user_id, verified_at FROM account_emails WHERE email=?').get(email),
    );
    assert.equal(accountRow.user_id, '501');
    assert.equal(accountRow.verified_at, null);

    const retryMoved = await rawPost('/api/auth/email/complete', payload);
    assert.equal(retryMoved.status, 410);
    assert.equal(retryMoved.headers.get('Set-Cookie'), null);
  } finally {
    sqlite.close();
  }
}

function seedResetSideEffects(
  sqlite: ReturnType<typeof fixture>['sqlite'],
  userId: string,
  email: string,
  now: number,
): void {
  sqlite
    .prepare('INSERT INTO oauth_clients(id, name, redirect_uris, created_at) VALUES(?, ?, ?, ?)')
    .run('race-client', 'Race Client', '["https://client.test/callback"]', now);
  sqlite
    .prepare(
      'INSERT INTO oauth_grants(id, user_id, client_id, scope, resource, created_at) VALUES(?, ?, ?, ?, ?, ?)',
    )
    .run('race-grant', userId, 'race-client', 'calendar:read', `${origin}/mcp`, now);
  sqlite
    .prepare(
      'INSERT INTO oauth_codes(hash, user_id, client_id, redirect_uri, challenge, scope, resource, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      'race-code-hash',
      userId,
      'race-client',
      'https://client.test/callback',
      'c'.repeat(43),
      'calendar:read',
      `${origin}/mcp`,
      now + 600_000,
    );
  sqlite
    .prepare(
      'INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at, password_salt) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      'other-challenge-hash',
      'reset',
      email,
      userId,
      'en',
      now + 1800_000,
      now,
      '00112233445566778899aabbccddeeff',
    );
}

async function testMovedResetChallengeHasNoRevocationOrConsumeSideEffects(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, rawPost, registerEmailAccount } =
    createHarness();
  try {
    const email = 'reset-race@example.test';
    const { sessionCookie, user } = await registerEmailAccount(email, 'reset-race-password-123');
    const now = Date.now();
    const beforeAccount = sqlRow(
      sqlite.prepare('SELECT password_hash FROM account_emails WHERE user_id=?').get(user.id),
    );
    seedResetSideEffects(sqlite, user.id, email, now);
    await ensureUser(env, '502');

    resetRateLimits();
    const forgot = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email, language: 'en' },
    });
    assert.equal(forgot.status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    const payload = await passwordRequest(env, '/api/auth/email/complete', {
      token,
      password: 'new-reset-password-456',
    });

    const restoreBatch = interceptNextBatch(env, () => {
      sqlite.prepare('UPDATE account_emails SET user_id=? WHERE email=?').run('502', email);
    });
    let raced: Response;
    let intercepted = false;
    try {
      raced = await rawPost('/api/auth/email/complete', payload);
    } finally {
      intercepted = restoreBatch();
    }

    assert.equal(intercepted, true);
    assert.equal(raced.status, 410);
    assert.equal(raced.headers.get('Set-Cookie'), null);
    const resetHash = await hash(token);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT used_at FROM email_challenges WHERE hash=?').get(resetHash))
        .used_at,
      null,
    );
    const survivingSession = await expectReply(
      await request('/api/auth/status', { cookie: sessionCookie }),
      replies.signedIn,
    );
    assert.equal(survivingSession.status, 'approved');
    assert.equal(survivingSession.user.id, user.id);
    assert.equal((await request('/api/events', { cookie: sessionCookie })).status, 403);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT revoked FROM oauth_grants WHERE id=?').get('race-grant'))
        .revoked,
      0,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT used FROM oauth_codes WHERE hash=?').get('race-code-hash'))
        .used,
      0,
    );
    assert.equal(
      sqlRow(
        sqlite
          .prepare('SELECT used_at FROM email_challenges WHERE hash=?')
          .get('other-challenge-hash'),
      ).used_at,
      null,
    );
    assert.equal(
      sqlRow(sqlite.prepare('SELECT password_hash FROM account_emails WHERE email=?').get(email))
        .password_hash,
      beforeAccount.password_hash,
    );
  } finally {
    sqlite.close();
  }
}

async function testPasswordResetCancelsPendingTelegramLinks(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, registerEmailAccount } = createHarness();
  try {
    const email = 'pending-link-reset@example.test';
    const owner = await registerEmailAccount(email, 'initial-reset-password-123');
    const pending = await request('/api/account/telegram', {
      method: 'POST',
      cookie: owner.sessionCookie,
    });
    assert.equal(pending.status, 200);
    const challenge = (await expectReply(pending, replies.challenge)).challenge;
    assert.equal((await inspectTelegramAuth(env, challenge, '987')).status, 'pending');
    const foreign = await registerEmailAccount(
      'foreign-reset@example.test',
      'foreign-reset-password-123',
    );
    const foreignPending = await request('/api/account/telegram', {
      method: 'POST',
      cookie: foreign.sessionCookie,
    });
    assert.equal(foreignPending.status, 200);
    const foreignChallenge = (await expectReply(foreignPending, replies.challenge)).challenge;

    resetRateLimits();
    const reset = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email },
    });
    assert.equal(reset.status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    const completed = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token, password: 'new-reset-password-456' },
    });
    assert.equal(completed.status, 200);
    await assert.rejects(decideTelegramAuth(env, challenge, '987', 'approve'), { status: 410 });
    assert.equal((await request('/api/events', { cookie: owner.sessionCookie })).status, 401);
    const foreignHash = await hash(foreignChallenge);
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT status FROM auth_requests WHERE request_hash=?').get(foreignHash),
      ).status,
      'pending',
      'Another account’s pending link must survive',
    );
  } finally {
    sqlite.close();
  }
}

async function testPasswordResetRevokesClaimedPendingTelegramLogin(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, registerEmailAccount } = createHarness();
  try {
    const { sessionCookie, user } = await registerEmailAccount(
      'recovery-tg@example.test',
      'initial-recovery-password-123',
    );
    const linkStart = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(linkStart.status, 200);
    const { challenge: linkChallenge } = await expectReply(linkStart, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, linkChallenge, '409')).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, linkChallenge, '409', 'approve')).status,
      'approved',
    );

    // Start a Telegram login in another browser and claim it with linked Telegram 409 (still pending).
    const loginStart = await request('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    assert.equal(loginStart.status, 201);
    const pendingCookie = cookie(loginStart);
    const pendingChallenge =
      new URL((await expectReply(loginStart, replies.login, 201)).botUrl).searchParams
        .get('start')
        ?.slice(5) ?? '';
    assert.equal((await inspectTelegramAuth(env, pendingChallenge, '409')).status, 'pending');

    // Complete a password reset on the email account.
    resetRateLimits();
    const forgot = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email: 'recovery-tg@example.test', language: 'en' },
    });
    assert.equal(forgot.status, 202);
    const resetToken = tokenFrom(emails.at(-1)?.text ?? '');
    const resetDone = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: resetToken, password: 'new-recovery-password-456' },
    });
    assert.equal(resetDone.status, 200);

    // The claimed pending Telegram login must be revoked and cannot be approved after recovery.
    assert.equal(
      sqlite.prepare("SELECT cookie_hash FROM auth_requests WHERE sender_id='409'").get(),
      undefined,
    );
    await assert.rejects(decideTelegramAuth(env, pendingChallenge, '409', 'approve'), {
      status: 410,
    });
    const status = await expectReply(
      await request('/api/auth/status', { cookie: pendingCookie }),
      replies.status,
    );
    assert.equal(status.status, 'expired');
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id));
  } finally {
    sqlite.close();
  }
}

describe('authentication concurrency and race regressions', () => {
  test(
    'cancels pending Telegram link challenges on password reset',
    testPasswordResetCancelsPendingTelegramLinks,
  );
  test(
    'leaves zero side effects when verify challenge email moved concurrently',
    testMovedVerifyChallengeHasNoSideEffects,
  );
  test(
    'leaves zero revocation or consume side effects when reset challenge moved concurrently',
    testMovedResetChallengeHasNoRevocationOrConsumeSideEffects,
  );
  test(
    'revokes claimed pending Telegram login sessions on password reset',
    testPasswordResetRevokesClaimedPendingTelegramLogin,
  );
});
