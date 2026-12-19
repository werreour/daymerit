import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { RECENT_AUTH_MS } from '../../src/server/core/session.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';
import { findApprovedAccountSessionByCookieHash } from '../../src/server/models/sessions.js';
import { ensureUser } from '../helpers/accounts.js';
import { profileForUser, acceptBotRegistration } from '../../src/server/models/users.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { cookie, sqlRow, tokenFrom } from '../support.js';

import { createHarness, interceptNextBatch } from '../auth-harness.js';
async function testTelegramUnlinkRevokesSessionsAndPreventsReattach(): Promise<void> {
  const { env, sqlite, emails, request, unlinkApproval, loginWithTelegram } = createHarness();
  try {
    const initial = await loginWithTelegram('301');
    assert.match(initial.user.id, /^acct_[0-9a-f-]{36}$/);
    const createdEvent = await request('/api/events', {
      method: 'POST',
      cookie: initial.sessionCookie,
      data: {
        id: 'tg-private-event',
        date: '2026-12-08',
        time: '10:00',
        title: 'Private Telegram activity',
        points: 5,
        context: 'Context',
        description: 'Description',
      },
    });
    assert.equal(createdEvent.status, 201);

    const attachStart = await request('/api/account/email', {
      method: 'POST',
      cookie: initial.sessionCookie,
      data: { email: 'unlink@example.test', language: 'en' },
    });
    assert.equal(attachStart.status, 202);
    const attachToken = tokenFrom(emails.at(-1)?.text ?? '');
    const attachDone = await request('/api/auth/email/complete', {
      method: 'POST',
      cookie: initial.sessionCookie,
      data: { token: attachToken, password: 'safe-unlink-password-123' },
    });
    assert.equal(attachDone.status, 200);
    const emailCookie = cookie(attachDone);

    const telegramLogin = await loginWithTelegram('301');
    assert.equal(telegramLogin.user.id, initial.user.id);
    const beforeUnlink = await request('/api/events', { cookie: telegramLogin.sessionCookie });
    assert.equal(beforeUnlink.status, 200);

    const unlinked = await request('/api/account/telegram', {
      headers: await unlinkApproval(emailCookie, '301'),
      method: 'DELETE',
      cookie: emailCookie,
    });
    assert.equal(unlinked.status, 200);
    assert.equal((await expectReply(unlinked, replies.profile)).telegram, null);

    const revokedSession = await request('/api/events', { cookie: telegramLogin.sessionCookie });
    assert.equal(revokedSession.status, 401);
    const emailEvents = await expectReply(
      await request('/api/events', { cookie: emailCookie }),
      replies.events,
    );
    assert.ok(emailEvents.events.some((event) => event.id === 'tg-private-event'));

    const botProfile = await acceptBotRegistration(env, '301', 'en');
    assert.notEqual(botProfile.id, initial.user.id);
    assert.ok(botProfile.id.startsWith('acct_'));
    const linkRow = sqlRow(
      sqlite
        .prepare("SELECT user_id FROM linked_accounts WHERE provider='telegram' AND provider_id=?")
        .get('301'),
    );
    assert.equal(linkRow.user_id, botProfile.id);

    const relogin = await loginWithTelegram('301');
    assert.equal(relogin.user.id, botProfile.id);
    const reloginEvents = await expectReply(
      await request('/api/events', { cookie: relogin.sessionCookie }),
      replies.events,
    );
    assert.equal(reloginEvents.events.length, 0);
    const originalProfile = await expectReply(
      await request('/api/profile', { cookie: emailCookie }),
      replies.profile,
    );
    assert.equal(originalProfile.id, initial.user.id);
    assert.equal(originalProfile.telegram, null);
  } finally {
    sqlite.close();
  }
}

async function testTelegramLinkStatusPollingWorksBeyondRecentAuthWindow(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    const { sessionCookie, user } = await registerEmailAccount(
      'poll-window@example.test',
      'poll-window-password-123',
    );
    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);

    const agedApprovedAt = Date.now() - RECENT_AUTH_MS - 60;
    sqlite
      .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
      .run(agedApprovedAt, user.id);

    const unauthenticated = await request(`/api/account/telegram/status?challenge=${challenge}`);
    assert.equal(unauthenticated.status, 401);

    const pendingStatus = await request(`/api/account/telegram/status?challenge=${challenge}`, {
      cookie: sessionCookie,
    });
    assert.equal(pendingStatus.status, 200);
    assert.equal((await expectReply(pendingStatus, replies.status)).status, 'pending');

    const startAgain = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(startAgain.status, 401);
    const attachEmail = await request('/api/account/email', {
      method: 'POST',
      cookie: sessionCookie,
      data: { email: 'second@example.test' },
    });
    assert.equal(attachEmail.status, 401);
    const disconnect = await request('/api/account/telegram', {
      method: 'DELETE',
      cookie: sessionCookie,
    });
    assert.equal(disconnect.status, 401);

    assert.equal((await inspectTelegramAuth(env, challenge, '601')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge, '601', 'approve')).status, 'approved');

    const approvedStatus = await request(`/api/account/telegram/status?challenge=${challenge}`, {
      cookie: sessionCookie,
    });
    assert.equal(approvedStatus.status, 200);
    assert.equal((await expectReply(approvedStatus, replies.status)).status, 'approved');
  } finally {
    sqlite.close();
  }
}

async function testDeletedUserNotResurrectedByAuthStatusOrRequest(): Promise<void> {
  const { sqlite, request, registerEmailAccount } = createHarness();
  try {
    const { sessionCookie, user } = await registerEmailAccount(
      'deleted-status@example.test',
      'deleted-status-password-123',
    );
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(user.id);
    sqlite.prepare('DELETE FROM users WHERE id=?').run(user.id);

    const statusResponse = await request('/api/auth/status', { cookie: sessionCookie });
    assert.equal(statusResponse.status, 200);
    const statusData = await expectReply(statusResponse, replies.status);
    assert.deepEqual(statusData, { status: 'expired', expiresAt: null, user: null });
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(user.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(user.id),
      undefined,
    );

    const requestResponse = await request('/api/auth/request', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(requestResponse.status, 201);
    const requestData = await expectReply(requestResponse, replies.login, 201);
    assert.equal(requestData.status, 'pending');
    assert.ok(cookie(requestResponse));
    assert.notEqual(cookie(requestResponse), sessionCookie);
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(user.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(user.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT cookie_hash FROM browser_sessions WHERE user_id=?').all(user.id)
        .length,
      0,
      'Orphaned approved session for deleted user must be removed on fresh request',
    );

    // Email login with a dangling account_emails row for a deleted user must reject BEFORE
    // creating any browser_sessions row and must NOT resurrect users/user_rubrics.
    const loginAttempt = await request('/api/auth/login', {
      method: 'POST',
      data: { email: 'deleted-status@example.test', password: 'deleted-status-password-123' },
    });
    assert.equal(loginAttempt.status, 403);
    assert.equal(loginAttempt.headers.get('Set-Cookie'), null);
    assert.equal(
      sqlite.prepare('SELECT cookie_hash FROM browser_sessions WHERE user_id=?').all(user.id)
        .length,
      0,
    );
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get(user.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(user.id),
      undefined,
    );
  } finally {
    sqlite.close();
  }
}

async function testDeletedAccountCannotBeResurrectedByEmailOrTelegram(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, registerEmailAccount, loginWithTelegram } =
    createHarness();
  try {
    // 1. Deleted email account: forgot-password sends nothing, existing reset token fails 410 without recreating users.
    const { user: resetUser } = await registerEmailAccount(
      'deleted-reset@example.test',
      'deleted-reset-password-123',
    );
    resetRateLimits();
    const resetSent = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email: 'deleted-reset@example.test', language: 'en' },
    });
    assert.equal(resetSent.status, 202);
    const resetToken = tokenFrom(emails.at(-1)?.text ?? '');

    sqlite.prepare('DELETE FROM users WHERE id=?').run(resetUser.id);
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(resetUser.id);

    const emailCountBefore = emails.length;
    resetRateLimits();
    const deletedForgot = await request('/api/auth/forgot-password', {
      method: 'POST',
      data: { email: 'deleted-reset@example.test', language: 'en' },
    });
    assert.equal(deletedForgot.status, 202);
    assert.equal(emails.length, emailCountBefore, 'Deleted account must not trigger reset mail');

    const inspectedReset = await request('/api/auth/email/inspect', {
      method: 'POST',
      data: { token: resetToken },
    });
    assert.equal(inspectedReset.status, 410);
    const completedReset = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: resetToken, password: 'resurrect-attempt-password-123' },
    });
    assert.equal(completedReset.status, 410);
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(resetUser.id), undefined);

    // 2. Deleted unverified email account: resend sends nothing, existing verify token fails 410 and keeps verified_at NULL.
    const { user: verifyUser } = await registerEmailAccount(
      'deleted-verify@example.test',
      'deleted-verify-password-123',
    );
    sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE user_id=?').run(verifyUser.id);
    resetRateLimits();
    const verifySent = await request('/api/auth/resend', {
      method: 'POST',
      data: { email: 'deleted-verify@example.test', language: 'en' },
    });
    assert.equal(verifySent.status, 202);
    const verifyToken = tokenFrom(emails.at(-1)?.text ?? '');

    sqlite.prepare('DELETE FROM users WHERE id=?').run(verifyUser.id);
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(verifyUser.id);

    const verifyMailBefore = emails.length;
    resetRateLimits();
    const deletedResend = await request('/api/auth/resend', {
      method: 'POST',
      data: { email: 'deleted-verify@example.test', language: 'en' },
    });
    assert.equal(deletedResend.status, 202);
    assert.equal(emails.length, verifyMailBefore, 'Deleted unverified account must not send mail');

    const completedVerify = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: verifyToken, password: 'deleted-verify-password-123' },
    });
    assert.equal(completedVerify.status, 410);
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(verifyUser.id), undefined);
    assert.equal(
      sqlRow(
        sqlite.prepare('SELECT verified_at FROM account_emails WHERE user_id=?').get(verifyUser.id),
      ).verified_at,
      null,
    );

    // 3. TOCTOU deletion mid-flight before completeChallengeBatch on attach and reset.
    const tgAttach = await loginWithTelegram('408');
    resetRateLimits();
    const attachStarted = await request('/api/account/email', {
      method: 'POST',
      cookie: tgAttach.sessionCookie,
      data: { email: 'toctou-attach@example.test', language: 'en' },
    });
    assert.equal(attachStarted.status, 202);
    const attachToken = tokenFrom(emails.at(-1)?.text ?? '');
    const restoreAttach = interceptNextBatch(env, () => {
      sqlite.prepare('DELETE FROM users WHERE id=?').run(tgAttach.user.id);
      sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(tgAttach.user.id);
    });
    const attachResp = await request('/api/auth/email/complete', {
      method: 'POST',
      cookie: tgAttach.sessionCookie,
      data: { token: attachToken, password: 'toctou-attach-password-123' },
    });
    assert.equal(restoreAttach(), true);
    assert.equal(attachResp.status, 410);
    assert.equal(
      sqlite.prepare('SELECT id FROM users WHERE id=?').get(tgAttach.user.id),
      undefined,
    );
    assert.equal(
      sqlite
        .prepare('SELECT user_id FROM account_emails WHERE email=?')
        .get('toctou-attach@example.test'),
      undefined,
    );

    // 4. Deleted Telegram-linked user: acceptBotRegistration and login approval fail 403 without recreating users.
    await assert.rejects(acceptBotRegistration(env, '408', 'en'), { status: 403 });
    const tgLoginStart = await request('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    assert.equal(tgLoginStart.status, 201);
    const tgChallenge =
      new URL((await expectReply(tgLoginStart, replies.login, 201)).botUrl).searchParams
        .get('start')
        ?.slice(5) ?? '';
    assert.equal((await inspectTelegramAuth(env, tgChallenge, '408')).status, 'pending');
    await assert.rejects(decideTelegramAuth(env, tgChallenge, '408', 'approve'), { status: 403 });
    assert.equal(
      sqlite.prepare('SELECT id FROM users WHERE id=?').get(tgAttach.user.id),
      undefined,
    );
  } finally {
    sqlite.close();
  }
}

async function testClaimedPendingTelegramLoginRotatesOnRetry(): Promise<void> {
  const { env, sqlite, request } = createHarness();
  try {
    const first = await request('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    assert.equal(first.status, 201);
    const cookie1 = cookie(first);
    const challenge1 =
      new URL((await expectReply(first, replies.login, 201)).botUrl).searchParams
        .get('start')
        ?.slice(5) ?? '';

    // Wrong Telegram user claims challenge1; retrying must rotate to a fresh session/challenge.
    assert.equal((await inspectTelegramAuth(env, challenge1, '410')).status, 'pending');
    const rotated = await request('/api/auth/request', {
      method: 'POST',
      cookie: cookie1,
      data: {},
    });
    assert.equal(rotated.status, 201);
    const cookie2 = cookie(rotated);
    const challenge2 =
      new URL((await expectReply(rotated, replies.login, 201)).botUrl).searchParams
        .get('start')
        ?.slice(5) ?? '';
    assert.notEqual(cookie2, cookie1);
    assert.notEqual(challenge2, challenge1);

    // Old claimed challenge is gone; intended user 411 can approve challenge2.
    await assert.rejects(decideTelegramAuth(env, challenge1, '410', 'approve'), { status: 410 });
    assert.equal((await inspectTelegramAuth(env, challenge2, '411')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge2, '411', 'approve')).status, 'approved');
    const { agreementId } = await expectReply(
      await request('/api/auth/options', { cookie: cookie2 }),
      replies.options,
    );
    assert.ok(agreementId);
    const accepted = await request('/api/auth/telegram/agreement', {
      method: 'POST',
      cookie: cookie2,
      data: { agreementId, termsAccepted: true },
    });
    assert.equal(accepted.status, 200);
    const approved = await expectReply(
      await request('/api/auth/status', { cookie: cookie(accepted) }),
      replies.signedIn,
    );
    assert.equal(approved.status, 'approved');
    assert.match(approved.user.id, /^acct_[0-9a-f-]{36}$/);
    assert.equal(approved.user.telegram?.id, '411');
  } finally {
    sqlite.close();
  }
}

async function testDeleteRoutesEnforceBrowserWriteRateLimit(): Promise<void> {
  const { sqlite, request, registerEmailAccount } = createHarness();
  try {
    const { sessionCookie, user } = await registerEmailAccount(
      'delete-limits@example.test',
      'delete-limits-password-123',
    );
    const futureReset = Date.now() + 60_000;
    const writeKey = await hash(`browser-write:${user.id}`);

    // A normal DELETE increments browser-write counter.
    const okDelete = await request('/api/oauth/connections/nonexistent-id', {
      method: 'DELETE',
      cookie: sessionCookie,
    });
    assert.equal(okDelete.status, 200);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(writeKey)).count,
      1,
    );

    // When browser-write quota is exhausted, both DELETE routes return 429 with Retry-After.
    sqlite
      .prepare('UPDATE request_limits SET count=120, reset_at=? WHERE key=?')
      .run(futureReset, writeKey);
    const blockedConnectionDelete = await request('/api/oauth/connections/nonexistent-id', {
      method: 'DELETE',
      cookie: sessionCookie,
    });
    assert.equal(blockedConnectionDelete.status, 429);
    assert.ok(blockedConnectionDelete.headers.get('Retry-After'));

    const blockedTelegramDelete = await request('/api/account/telegram', {
      method: 'DELETE',
      cookie: sessionCookie,
    });
    assert.equal(blockedTelegramDelete.status, 429);
    assert.ok(blockedTelegramDelete.headers.get('Retry-After'));
  } finally {
    sqlite.close();
  }
}

async function testAccountSessionSingleQuerySemanticsAndExplain(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount, loginWithTelegram } = createHarness();
  try {
    // 1. Verify single-query PK EXPLAIN plan for findApprovedAccountSessionByCookieHash and batched profileForUser.
    const probeUser = await ensureUser(env, 'explain-u1', 'en');
    const capturedSessionSql: string[] = [];
    const capturedProfileSql: string[] = [];
    let batchCalls = 0;
    const originalPrepare = env.DB.prepare.bind(env.DB);
    const originalBatch = env.DB.batch.bind(env.DB);
    let captureTarget: string[] | null = capturedSessionSql;
    env.DB.prepare = (sqlText: string) => {
      captureTarget?.push(sqlText);
      return originalPrepare(sqlText);
    };
    env.DB.batch = async <T = unknown>(statements: D1PreparedStatement[]) => {
      batchCalls += 1;
      return originalBatch<T>(statements);
    };

    try {
      await findApprovedAccountSessionByCookieHash(env, await hash('z'.repeat(43)), Date.now());
      captureTarget = capturedProfileSql;
      const profile = await profileForUser(env, probeUser);
      assert.equal(profile.id, 'explain-u1');
      assert.equal(profile.email, null);
      assert.equal(profile.telegram, null);
    } finally {
      env.DB.prepare = originalPrepare;
      env.DB.batch = originalBatch;
    }

    assert.equal(capturedSessionSql.length, 1);
    const sessionPlan = (
      sqlite.prepare(`EXPLAIN QUERY PLAN ${capturedSessionSql[0]}`).all() as Array<{
        detail: string;
      }>
    ).map((row) => row.detail);
    assert.ok(
      sessionPlan.some((line) =>
        line.includes('SEARCH browser_sessions USING INDEX sqlite_autoindex_browser_sessions_1'),
      ),
      `Expected browser_sessions PK search: ${sessionPlan.join(' | ')}`,
    );
    assert.ok(
      sessionPlan.some((line) =>
        line.includes('SEARCH users USING INDEX sqlite_autoindex_users_1 (id=?) LEFT-JOIN'),
      ),
      `Expected users PK LEFT-JOIN: ${sessionPlan.join(' | ')}`,
    );
    assert.ok(
      sessionPlan.some((line) =>
        line.includes(
          'SEARCH account_emails USING INDEX sqlite_autoindex_account_emails_1 (user_id=?) LEFT-JOIN',
        ),
      ),
      `Expected account_emails PK LEFT-JOIN: ${sessionPlan.join(' | ')}`,
    );
    assert.ok(
      !sessionPlan.some((line) => line.includes('SCAN ') || line.includes('TEMP B-TREE')),
      `Unexpected scan/temp b-tree in session query: ${sessionPlan.join(' | ')}`,
    );

    assert.equal(batchCalls, 1, 'profileForUser must issue a single db.batch roundtrip');
    assert.equal(capturedProfileSql.length, 4);
    for (const sqlText of capturedProfileSql) {
      assert.ok(!sqlText.includes('"users"'), `profileForUser should not join users: ${sqlText}`);
      const plan = (
        sqlite.prepare(`EXPLAIN QUERY PLAN ${sqlText}`).all() as Array<{ detail: string }>
      ).map((row) => row.detail);
      assert.ok(
        plan.some(
          (line) =>
            line.includes('SEARCH ') &&
            (line.includes('USING INDEX') || line.includes('USING COVERING INDEX')),
        ),
        `Expected indexed lookup in profileForUser: ${plan.join(' | ')}`,
      );
      assert.ok(
        !plan.some((line) => line.includes('SCAN ')),
        `Unexpected scan in profileForUser: ${plan.join(' | ')}`,
      );
    }

    // 2. Missing cookie -> 401.
    assert.equal((await request('/api/rubric')).status, 401);
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${'a'.repeat(43)}` })).status,
      401,
    );

    // 3. Pending session -> 401 on protected API, while /api/auth/status still reads pending via browserSession.
    const pendingStart = await request('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    assert.equal(pendingStart.status, 201);
    const pendingCookie = cookie(pendingStart);
    assert.equal((await request('/api/rubric', { cookie: pendingCookie })).status, 401);
    const pendingStatus = await expectReply(
      await request('/api/auth/status', { cookie: pendingCookie }),
      replies.status,
    );
    assert.equal(pendingStatus.status, 'pending');

    // 4. Expired approved session -> 401.
    const { sessionCookie: emailCookie, user: emailUser } = await registerEmailAccount(
      'session-gate@example.test',
      'session-gate-password-123',
    );
    const expiredCookieVal = 'e'.repeat(43);
    const past = Date.now() - 60_000;
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash, expires_at, created_at, approved_at,user_id,auth_method)
         VALUES(?,?,?,?,?, 'email')`,
      )
      .run(await hash(expiredCookieVal), past, past - 100, past - 100, emailUser.id);
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${expiredCookieVal}` })).status,
      401,
    );

    // Reject malformed sessions at the database boundary, even with a valid Telegram ID.
    await ensureUser(env, '503', 'en');
    const future = Date.now() + 3600_000;
    const insert =
      sqlite.prepare(`INSERT INTO browser_sessions(cookie_hash,auth_method,expires_at,created_at,approved_at,user_id,sender_id)
      VALUES (?,'telegram',?,?,?,?,'503')`);
    for (const [account, approved] of [
      ['', past],
      [null, past],
      ['503', null],
      ['missing', past],
    ] as const) {
      assert.throws(() => insert.run('invalid', future, past, approved, account), /constraint/i);
    }
    // 7. Account precondition header: matching -> 200, mismatched -> 409.
    assert.equal(
      (
        await request('/api/rubric', {
          cookie: emailCookie,
          headers: { [ACCOUNT_PRECONDITION_HEADER]: emailUser.id },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request('/api/rubric', {
          cookie: emailCookie,
          headers: { [ACCOUNT_PRECONDITION_HEADER]: 'wrong-account' },
        })
      ).status,
      409,
    );

    // 8. Unverified email session: GET /api/profile -> 200 (emailVerified: false), protected routes -> 403.
    //    Meanwhile TG-only session and TG session with unverified email row still pass -> 200.
    sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE user_id=?').run(emailUser.id);
    const unverifiedProfile = await request('/api/profile', { cookie: emailCookie });
    assert.equal(unverifiedProfile.status, 200);
    assert.equal((await expectReply(unverifiedProfile, replies.profile)).emailVerified, false);
    assert.equal((await request('/api/rubric', { cookie: emailCookie })).status, 403);
    assert.equal(
      (
        await request('/api/profile', {
          method: 'PATCH',
          cookie: emailCookie,
          data: { language: 'de' },
        })
      ).status,
      403,
    );

    const tgOnly = await loginWithTelegram('504');
    assert.equal((await request('/api/rubric', { cookie: tgOnly.sessionCookie })).status, 200);
    // Telegram session on an account whose email row is unverified still passes verifiedEmailSession.
    const tgOnEmailCookieVal = 't'.repeat(43);
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash, expires_at, created_at, approved_at,user_id,auth_method)
         VALUES(?,?,?,?,?, 'telegram')`,
      )
      .run(await hash(tgOnEmailCookieVal), future, past, past, emailUser.id);
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${tgOnEmailCookieVal}` })).status,
      200,
    );

    // Account deletion cascades sessions. Recreating the ID cannot restore them.
    sqlite.prepare('DELETE FROM users WHERE id=?').run(emailUser.id);
    const deletedRes = await request('/api/rubric', { cookie: emailCookie });
    assert.equal(deletedRes.status, 401);
    await ensureUser(env, emailUser.id);
    assert.equal((await request('/api/rubric', { cookie: emailCookie })).status, 401);
  } finally {
    sqlite.close();
  }
}

describe('authentication concurrency and race regressions', () => {
  test(
    'revokes Telegram-linked sessions on unlink and prevents reattach races',
    testTelegramUnlinkRevokesSessionsAndPreventsReattach,
  );
  test(
    'allows Telegram link status polling beyond the recent-auth window',
    testTelegramLinkStatusPollingWorksBeyondRecentAuthWindow,
  );
  test(
    'prevents auth status and request endpoints from resurrecting deleted users',
    testDeletedUserNotResurrectedByAuthStatusOrRequest,
  );
  test(
    'prevents email or Telegram flows from resurrecting deleted accounts',
    testDeletedAccountCannotBeResurrectedByEmailOrTelegram,
  );
  test(
    'rotates claimed pending Telegram login sessions on retry',
    testClaimedPendingTelegramLoginRotatesOnRetry,
  );
  test(
    'enforces browser write rate limits on DELETE routes',
    testDeleteRoutesEnforceBrowserWriteRateLimit,
  );
  test(
    'verifies single-query account session lookup semantics and EXPLAIN query plan',
    testAccountSessionSingleQuerySemanticsAndExplain,
  );
});

test('messenger approval requires the email shown when the link started', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  onTestFinished(() => sqlite.close());
  const owner = await registerEmailAccount('before@example.test', 'safe-example-password-123');
  const response = await request('/api/account/telegram', {
    method: 'POST',
    data: {},
    cookie: owner.sessionCookie,
  });
  const { challenge } = await expectReply(response, replies.link);
  await inspectTelegramAuth(env, challenge, '738');
  sqlite
    .prepare('UPDATE account_emails SET email=? WHERE user_id=?')
    .run('after@example.test', owner.user.id);
  await assert.rejects(decideTelegramAuth(env, challenge, '738', 'approve'), { status: 409 });
  assert.equal(
    sqlite.prepare('SELECT user_id FROM linked_accounts WHERE user_id=?').get(owner.user.id),
    undefined,
  );
});

test('a session aging between an unlink request and its write leaves the link intact', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, registerEmailAccount, linkTelegramToAccount, unlinkApproval } =
    createHarness();
  onTestFinished(() => sqlite.close());
  const owner = await registerEmailAccount('fresh@example.test', 'safe-example-password-123');
  await linkTelegramToAccount(owner.sessionCookie, '739');
  const headers = await unlinkApproval(owner.sessionCookie, '739');
  const restore = interceptNextBatch(env, () => {
    sqlite
      .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
      .run(Date.now() - RECENT_AUTH_MS - 1000, owner.user.id);
  });
  const result = await request('/api/account/telegram', {
    method: 'DELETE',
    cookie: owner.sessionCookie,
    headers,
  });
  assert.equal(restore(), true);
  assert.equal(result.status, 410);
  assert.equal(
    sqlite.prepare('SELECT provider_id FROM linked_accounts WHERE user_id=?').get(owner.user.id)
      ?.provider_id,
    '739',
  );
});
