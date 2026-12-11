import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../src/server/core/crypto.js';
import type { Env } from '../src/server/core/types.js';
import { RECENT_AUTH_SECONDS } from '../src/server/core/session.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../src/shared/config.js';
import { findApprovedAccountSessionByCookieHash } from '../src/server/models/sessions.js';
import { ensureUser, profileForUser, telegramAccount } from '../src/server/models/users.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import { pkceS256Challenge } from '../src/server/use-cases/oauth/validation.js';
import {
  cookie,
  fixture,
  passwordRequest,
  type RequestOptions,
  sqlRow,
  testJson,
  tokenFrom,
} from './support.js';

const origin = 'https://ritm.test';

function createHarness() {
  const { env, sqlite, emails, fetch, resetRateLimits } = fixture();

  async function request(
    path: string,
    { method = 'GET', data, cookie: sessionCookie, headers = {} }: RequestOptions = {},
  ) {
    const body =
      data === undefined ? undefined : JSON.stringify(await passwordRequest(env, path, data));
    return fetch(`${origin}${path}`, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body }),
    });
  }

  async function rawPost(path: string, payload: unknown, sessionCookie?: string) {
    return fetch(`${origin}${path}`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
      },
      body: JSON.stringify(payload),
    });
  }

  async function form(path: string, data: Record<string, string>) {
    return fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(data),
    });
  }

  async function loginWithTelegram(telegramId: string) {
    const started = await request('/api/auth/request', { method: 'POST', data: {} });
    assert.equal(started.status, 201);
    const sessionCookie = cookie(started);
    const startedData = await testJson(started);
    const challenge = new URL(startedData.botUrl).searchParams.get('start')?.slice(5) ?? '';
    assert.ok(challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, telegramId)).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, challenge, telegramId, 'approve')).status,
      'approved',
    );
    const status = await testJson(await request('/api/auth/status', { cookie: sessionCookie }));
    assert.equal(status.status, 'approved');
    return { sessionCookie, user: status.user };
  }

  async function registerEmailAccount(email: string, password: string) {
    resetRateLimits();
    const started = await request('/api/auth/register', {
      method: 'POST',
      data: { email, language: 'en' },
    });
    assert.equal(started.status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    const completed = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token, password },
    });
    assert.equal(completed.status, 200);
    const sessionCookie = cookie(completed);
    const data = await testJson(completed);
    return { sessionCookie, user: data.user };
  }

  return {
    env,
    sqlite,
    emails,
    resetRateLimits,
    request,
    rawPost,
    form,
    loginWithTelegram,
    registerEmailAccount,
  };
}

function interceptNextBatch(env: Env, onBeforeBatch: () => void): () => boolean {
  const originalBatch = env.DB.batch.bind(env.DB);
  let intercepted = false;
  async function batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    if (!intercepted) {
      intercepted = true;
      onBeforeBatch();
    }
    return originalBatch<T>(statements);
  }
  env.DB.batch = batch;
  return () => {
    env.DB.batch = originalBatch;
    return intercepted;
  };
}

async function testTelegramUnlinkRevokesSessionsAndPreventsReattach(): Promise<void> {
  const { env, sqlite, emails, request, loginWithTelegram } = createHarness();
  try {
    const initial = await loginWithTelegram('301');
    assert.equal(initial.user.id, '301');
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
    assert.equal(telegramLogin.user.id, '301');
    const beforeUnlink = await request('/api/events', { cookie: telegramLogin.sessionCookie });
    assert.equal(beforeUnlink.status, 200);

    const unlinked = await request('/api/account/telegram', {
      method: 'DELETE',
      cookie: emailCookie,
    });
    assert.equal(unlinked.status, 200);
    assert.equal((await testJson(unlinked)).telegram, null);

    const revokedSession = await request('/api/events', { cookie: telegramLogin.sessionCookie });
    assert.equal(revokedSession.status, 401);
    const emailEvents = await testJson(await request('/api/events', { cookie: emailCookie }));
    assert.ok(emailEvents.events.some((event) => event.id === 'tg-private-event'));

    const botProfile = await telegramAccount(env, '301', 'en');
    assert.notEqual(botProfile.id, '301');
    assert.ok(botProfile.id.startsWith('acct_'));
    const linkRow = sqlRow(
      sqlite
        .prepare("SELECT user_id FROM linked_accounts WHERE provider='telegram' AND provider_id=?")
        .get('301'),
    );
    assert.equal(linkRow.user_id, botProfile.id);

    const relogin = await loginWithTelegram('301');
    assert.equal(relogin.user.id, botProfile.id);
    const reloginEvents = await testJson(
      await request('/api/events', { cookie: relogin.sessionCookie }),
    );
    assert.equal(reloginEvents.events.length, 0);
    const originalProfile = await testJson(await request('/api/profile', { cookie: emailCookie }));
    assert.equal(originalProfile.id, '301');
    assert.equal(originalProfile.telegram, null);
  } finally {
    sqlite.close();
  }
}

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
      now + 600,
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
      now + 1800,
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
    const now = Math.floor(Date.now() / 1000);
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
    const survivingSession = await testJson(
      await request('/api/auth/status', { cookie: sessionCookie }),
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

async function testRepeatedEmptyAccountAdoptionApprovalIsIdempotent(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await telegramAccount(env, '401', 'en');
    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('tg-existing-event', '2026-12-08', '11:00', 'Existing Telegram event', 6, '401');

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
    const { challenge } = await testJson(started);

    assert.equal((await inspectTelegramAuth(env, challenge, '401')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge, '401', 'approve')).status, 'approved');
    assert.equal((await decideTelegramAuth(env, challenge, '401', 'approve')).status, 'approved');
    await assert.rejects(decideTelegramAuth(env, challenge, '402', 'approve'), { status: 409 });
    await assert.rejects(decideTelegramAuth(env, challenge, '401', 'deny'), { status: 409 });

    const profile = await testJson(await request('/api/profile', { cookie: sessionCookie }));
    assert.equal(profile.id, '401');
    assert.equal(profile.email, 'adopt-retry@example.test');
    assert.equal(profile.telegram?.id, '401');
    const events = await testJson(await request('/api/events', { cookie: sessionCookie }));
    assert.ok(events.events.some((event) => event.id === 'tg-existing-event'));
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
    const { challenge } = await testJson(started);

    const agedApprovedAt = Math.floor(Date.now() / 1000) - RECENT_AUTH_SECONDS - 60;
    sqlite
      .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
      .run(agedApprovedAt, user.id);

    const unauthenticated = await request(`/api/account/telegram/status?challenge=${challenge}`);
    assert.equal(unauthenticated.status, 401);

    const pendingStatus = await request(`/api/account/telegram/status?challenge=${challenge}`, {
      cookie: sessionCookie,
    });
    assert.equal(pendingStatus.status, 200);
    assert.equal((await testJson(pendingStatus)).status, 'pending');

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
    assert.equal((await testJson(approvedStatus)).status, 'approved');
  } finally {
    sqlite.close();
  }
}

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
  const code = new URL((await testJson(consent)).redirect).searchParams.get('code') ?? '';
  assert.ok(code);
  return code;
}

async function testOAuthRejectsMissingAccountOnCodeAndRefresh(): Promise<void> {
  const { sqlite, request, form, registerEmailAccount } = createHarness();
  try {
    assert.equal((await request('/.well-known/security.txt')).status, 404);
    assert.equal((await request('/.well-known/oauth-authorization-server')).status, 200);

    const { sessionCookie, user } = await registerEmailAccount(
      'oauth-deleted@example.test',
      'oauth-deleted-password-123',
    );
    const registered = await request('/oauth/register', {
      method: 'POST',
      data: {
        client_name: 'Race OAuth Client',
        redirect_uris: ['https://client.test/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    assert.equal(registered.status, 201);
    const client = await testJson(registered);
    const verifier = 'v'.repeat(43);
    const pkce = await pkceS256Challenge(verifier);
    const consentParams = {
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      response_type: 'code',
      code_challenge: pkce,
      code_challenge_method: 'S256',
      scope: '   ',
      state: 'oauth-race-state',
      resource: `${origin}/mcp`,
      decision: 'approve',
    };

    const codeForRefresh = await approveOAuthCode(request, sessionCookie, consentParams);
    const codeForDeleted = await approveOAuthCode(request, sessionCookie, consentParams);
    const exchanged = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: codeForRefresh,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(exchanged.status, 200);
    const issuedTokens = await testJson(exchanged);
    assert.equal(issuedTokens.scope, 'calendar:read calendar:write');

    const grantsBefore = sqlite.prepare('SELECT id FROM oauth_grants').all().length;
    const tokensBefore = sqlite.prepare('SELECT hash FROM oauth_tokens').all().length;

    sqlite.exec('PRAGMA foreign_keys = OFF');
    sqlite.prepare('DELETE FROM users WHERE id=?').run(user.id);
    sqlite.exec('PRAGMA foreign_keys = ON');

    const codeAttempt = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: codeForDeleted,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(codeAttempt.status, 400);
    assert.equal((await testJson(codeAttempt)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT id FROM oauth_grants').all().length, grantsBefore);
    const deletedCodeHash = await hash(codeForDeleted);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT used FROM oauth_codes WHERE hash=?').get(deletedCodeHash)).used,
      0,
    );

    const refreshAttempt = await form('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: issuedTokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(refreshAttempt.status, 400);
    assert.equal((await testJson(refreshAttempt)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT hash FROM oauth_tokens').all().length, tokensBefore);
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
    const challenge = (await testJson(pending)).challenge;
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
    const foreignChallenge = (await testJson(foreignPending)).challenge;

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
        sqlite.prepare('SELECT status FROM browser_sessions WHERE request_hash=?').get(foreignHash),
      ).status,
      'pending',
      'Another account’s pending link must survive',
    );
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionCleansPreAdoptionStateAndOrphans(): Promise<void> {
  const { env, sqlite, emails, resetRateLimits, request, form, registerEmailAccount } =
    createHarness();
  try {
    await telegramAccount(env, '403', 'en');
    sqlite
      .prepare(
        'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('tg-owner-403-event', '2026-12-08', '09:00', 'Populated Telegram event', 7, '403');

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
    const client = await testJson(registered);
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
    const primaryChallenge = (await testJson(primaryLink)).challenge;

    const siblingLink = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(siblingLink.status, 200);
    const siblingChallenge = (await testJson(siblingLink)).challenge;

    assert.equal((await inspectTelegramAuth(env, primaryChallenge, '403')).status, 'pending');
    assert.equal((await inspectTelegramAuth(env, siblingChallenge, '404')).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, primaryChallenge, '403', 'approve')).status,
      'approved',
    );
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
    assert.equal((await testJson(primaryStatus)).status, 'approved');

    const siblingStatus = await request(
      `/api/account/telegram/status?challenge=${siblingChallenge}`,
      { cookie: sessionCookie },
    );
    assert.equal(siblingStatus.status, 200);
    assert.equal((await testJson(siblingStatus)).status, 'expired');
    await assert.rejects(decideTelegramAuth(env, siblingChallenge, '404', 'approve'), {
      status: 410,
    });

    // Pre-adoption OAuth code is invalidated and cannot mint tokens on the dead account.
    const codeRow = sqlRow(
      sqlite.prepare('SELECT used FROM oauth_codes WHERE hash=?').get(await hash(preAdoptionCode)),
    );
    assert.equal(codeRow.used, 1);
    const exchanged = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: preAdoptionCode,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(exchanged.status, 400);
    assert.equal((await testJson(exchanged)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT id FROM oauth_grants').all().length, 0);

    // Pre-adoption email challenge is invalidated and cannot be completed.
    const resetRow = sqlRow(
      sqlite
        .prepare('SELECT used_at FROM email_challenges WHERE hash=?')
        .get(await hash(preAdoptionResetToken)),
    );
    assert.notEqual(resetRow.used_at, null);
    const resetComplete = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token: preAdoptionResetToken, password: 'should-fail-password-123' },
    });
    assert.equal(resetComplete.status, 410);

    // Orphan empty account rows are cleanly removed while canonical owner rows remain intact.
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(emptyUser.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(emptyUser.id),
      undefined,
    );
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(emptyUser.id),
      undefined,
    );
    const ownerProfile = await testJson(await request('/api/profile', { cookie: sessionCookie }));
    assert.equal(ownerProfile.id, '403');
    assert.equal(ownerProfile.email, 'adopt-clean@example.test');
    assert.equal(ownerProfile.telegram?.id, '403');
  } finally {
    sqlite.close();
  }
}

async function testEmptyAccountAdoptionPreservesUserForHistoricalRevokedGrant(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await telegramAccount(env, '405', 'en');
    const { sessionCookie, user: emptyUser } = await registerEmailAccount(
      'adopt-history@example.test',
      'adopt-history-password-123',
    );
    const now = Math.floor(Date.now() / 1000);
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
    const { challenge } = await testJson(started);
    assert.equal((await inspectTelegramAuth(env, challenge, '405')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge, '405', 'approve')).status, 'approved');

    // Adoption succeeds and burns unused codes, while keeping the historical user row for FK integrity.
    const profile = await testJson(await request('/api/profile', { cookie: sessionCookie }));
    assert.equal(profile.id, '405');
    assert.equal(profile.email, 'adopt-history@example.test');
    assert.equal(
      sqlRow(sqlite.prepare('SELECT used FROM oauth_codes WHERE hash=?').get('hist-unused-code'))
        .used,
      1,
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
    await telegramAccount(env, '406', 'en');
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
    const { challenge } = await testJson(started);
    assert.equal((await inspectTelegramAuth(env, challenge, '406')).status, 'pending');

    // Intercept the 2nd batch (after canAdoptEmptyAccount's 1st batch) to populate the account mid-flight.
    const originalBatch = env.DB.batch.bind(env.DB);
    let batchCount = 0;
    let injected = false;
    async function raceBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      batchCount += 1;
      if (batchCount === 2) {
        injected = true;
        sqlite
          .prepare(
            'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
          )
          .run('raced-event', '2026-12-08', '15:00', 'Populated mid-race', 5, racedUser.id);
      }
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceBatch;
    try {
      await assert.rejects(decideTelegramAuth(env, challenge, '406', 'approve'), { status: 409 });
    } finally {
      env.DB.batch = originalBatch;
    }

    assert.equal(injected, true);
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(racedUser.id));
    assert.ok(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(racedUser.id),
    );
    assert.ok(sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id=?').get(racedUser.id));
    const emailRow = sqlRow(
      sqlite
        .prepare('SELECT user_id FROM account_emails WHERE email=?')
        .get('adopt-toctou@example.test'),
    );
    assert.equal(emailRow.user_id, racedUser.id);
    const events = await testJson(await request('/api/events', { cookie: sessionCookie }));
    assert.ok(events.events.some((event) => event.id === 'raced-event'));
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
    sqlite.prepare('DELETE FROM user_revisions WHERE user_id=?').run(user.id);
    sqlite.prepare('DELETE FROM users WHERE id=?').run(user.id);

    const statusResponse = await request('/api/auth/status', { cookie: sessionCookie });
    assert.equal(statusResponse.status, 200);
    const statusData = await testJson(statusResponse);
    assert.deepEqual(statusData, { status: 'expired', expiresAt: null, user: null });
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(user.id),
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
    const requestData = await testJson(requestResponse);
    assert.equal(requestData.status, 'pending');
    assert.ok(cookie(requestResponse));
    assert.notEqual(cookie(requestResponse), sessionCookie);
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
    assert.equal(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(user.id),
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
    // creating any browser_sessions row and must NOT resurrect users/user_revisions/user_rubrics.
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
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(user.id),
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

async function testEmptyAccountAdoptionToctouProtectsCustomizedRubric(): Promise<void> {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  try {
    await telegramAccount(env, '407', 'en');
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
    const { challenge } = await testJson(started);
    assert.equal((await inspectTelegramAuth(env, challenge, '407')).status, 'pending');

    // Simulate a rubric edit (version -> 2) arriving between canAdoptEmptyAccount and the atomic batch.
    const originalBatch = env.DB.batch.bind(env.DB);
    let batchCount = 0;
    async function raceRubricBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      batchCount += 1;
      if (batchCount === 2) {
        sqlite.prepare('UPDATE user_rubrics SET version = 2 WHERE user_id = ?').run(rubricUser.id);
      }
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceRubricBatch;
    try {
      await assert.rejects(decideTelegramAuth(env, challenge, '407', 'approve'), { status: 409 });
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
    await telegramAccount(env, '408', 'en');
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
    const { challenge: preflightChallenge } = await testJson(preflightLink);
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
        .prepare('SELECT period, points FROM user_targets WHERE user_id=?')
        .get(preflightUser.id),
    );
    assert.equal(preflightTarget.period, 'day');
    assert.equal(preflightTarget.points, 20);

    await telegramAccount(env, '409', 'en');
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
    const { challenge: racedChallenge } = await testJson(racedLink);
    assert.equal((await inspectTelegramAuth(env, racedChallenge, '409')).status, 'pending');

    // Simulate a custom target save arriving between canAdoptEmptyAccount and the atomic batch.
    const originalBatch = env.DB.batch.bind(env.DB);
    let batchCount = 0;
    async function raceTargetBatch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      batchCount += 1;
      if (batchCount === 2) {
        sqlite
          .prepare('INSERT INTO user_targets(user_id, period, points) VALUES(?, ?, ?)')
          .run(racedUser.id, 'week', 105);
      }
      return originalBatch<T>(statements);
    }
    env.DB.batch = raceTargetBatch;
    try {
      await assert.rejects(decideTelegramAuth(env, racedChallenge, '409', 'approve'), {
        status: 409,
      });
    } finally {
      env.DB.batch = originalBatch;
    }

    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(racedUser.id));
    assert.ok(
      sqlite.prepare('SELECT user_id FROM user_revisions WHERE user_id=?').get(racedUser.id),
    );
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
      sqlite.prepare('SELECT period, points FROM user_targets WHERE user_id=?').get(racedUser.id),
    );
    assert.equal(racedTarget.period, 'week');
    assert.equal(racedTarget.points, 105);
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
    sqlite.prepare('DELETE FROM user_revisions WHERE user_id=?').run(resetUser.id);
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
    sqlite.prepare('DELETE FROM user_revisions WHERE user_id=?').run(verifyUser.id);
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
      sqlite.prepare('DELETE FROM user_revisions WHERE user_id=?').run(tgAttach.user.id);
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

    // 4. Deleted Telegram-linked user: telegramAccount and login approval fail 403 without recreating users.
    await assert.rejects(telegramAccount(env, '408', 'en'), { status: 403 });
    const tgLoginStart = await request('/api/auth/request', { method: 'POST', data: {} });
    assert.equal(tgLoginStart.status, 201);
    const tgChallenge =
      new URL((await testJson(tgLoginStart)).botUrl).searchParams.get('start')?.slice(5) ?? '';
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
    const { challenge: linkChallenge } = await testJson(linkStart);
    assert.equal((await inspectTelegramAuth(env, linkChallenge, '409')).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, linkChallenge, '409', 'approve')).status,
      'approved',
    );

    // Start a Telegram login in another browser and claim it with linked Telegram 409 (still pending).
    const loginStart = await request('/api/auth/request', { method: 'POST', data: {} });
    assert.equal(loginStart.status, 201);
    const pendingCookie = cookie(loginStart);
    const pendingChallenge =
      new URL((await testJson(loginStart)).botUrl).searchParams.get('start')?.slice(5) ?? '';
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
      sqlite.prepare("SELECT cookie_hash FROM browser_sessions WHERE telegram_user_id='409'").get(),
      undefined,
    );
    await assert.rejects(decideTelegramAuth(env, pendingChallenge, '409', 'approve'), {
      status: 410,
    });
    const status = await testJson(await request('/api/auth/status', { cookie: pendingCookie }));
    assert.equal(status.status, 'expired');
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id));
  } finally {
    sqlite.close();
  }
}

async function testClaimedPendingTelegramLoginRotatesOnRetry(): Promise<void> {
  const { env, sqlite, request } = createHarness();
  try {
    const first = await request('/api/auth/request', { method: 'POST', data: {} });
    assert.equal(first.status, 201);
    const cookie1 = cookie(first);
    const challenge1 =
      new URL((await testJson(first)).botUrl).searchParams.get('start')?.slice(5) ?? '';

    // Unclaimed pending request is reused without rotating cookie.
    const reused = await request('/api/auth/request', {
      method: 'POST',
      cookie: cookie1,
      data: {},
    });
    assert.equal(reused.status, 200);
    assert.equal(reused.headers.get('Set-Cookie'), null);
    assert.equal(
      new URL((await testJson(reused)).botUrl).searchParams.get('start')?.slice(5),
      challenge1,
    );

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
      new URL((await testJson(rotated)).botUrl).searchParams.get('start')?.slice(5) ?? '';
    assert.notEqual(cookie2, cookie1);
    assert.notEqual(challenge2, challenge1);

    // Old claimed challenge is gone; intended user 411 can approve challenge2.
    await assert.rejects(decideTelegramAuth(env, challenge1, '410', 'approve'), { status: 410 });
    assert.equal((await inspectTelegramAuth(env, challenge2, '411')).status, 'pending');
    assert.equal((await decideTelegramAuth(env, challenge2, '411', 'approve')).status, 'approved');
    const approved = await testJson(await request('/api/auth/status', { cookie: cookie2 }));
    assert.equal(approved.status, 'approved');
    assert.equal(approved.user.id, '411');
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
    const futureReset = Math.floor(Date.now() / 1000) + 60;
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
      await findApprovedAccountSessionByCookieHash(
        env,
        await hash('z'.repeat(43)),
        Math.floor(Date.now() / 1000),
      );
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
    assert.equal(capturedProfileSql.length, 5);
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
    const pendingStart = await request('/api/auth/request', { method: 'POST', data: {} });
    assert.equal(pendingStart.status, 201);
    const pendingCookie = cookie(pendingStart);
    assert.equal((await request('/api/rubric', { cookie: pendingCookie })).status, 401);
    const pendingStatus = await testJson(
      await request('/api/auth/status', { cookie: pendingCookie }),
    );
    assert.equal(pendingStatus.status, 'pending');

    // 4. Expired approved session -> 401.
    const { sessionCookie: emailCookie, user: emailUser } = await registerEmailAccount(
      'session-gate@example.test',
      'session-gate-password-123',
    );
    const expiredCookieVal = 'e'.repeat(43);
    const past = Math.floor(Date.now() / 1000) - 60;
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, approved_at, metadata, user_id, auth_method)
         VALUES(?, ?, 'approved', ?, ?, ?, ?, '{}', ?, 'email')`,
      )
      .run(
        await hash(expiredCookieVal),
        await hash('expired-req'),
        past,
        past,
        past - 100,
        past - 100,
        emailUser.id,
      );
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${expiredCookieVal}` })).status,
      401,
    );

    // 5. Malformed approved session with empty user_id and NULL telegram_user_id -> 401 (not 403).
    const malformedCookieVal = 'm'.repeat(43);
    const future = Math.floor(Date.now() / 1000) + 3600;
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, approved_at, metadata, user_id, telegram_user_id, auth_method)
         VALUES(?, ?, 'approved', ?, ?, ?, ?, '{}', '', NULL, 'telegram')`,
      )
      .run(await hash(malformedCookieVal), await hash('malformed-req'), future, future, past, past);
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${malformedCookieVal}` })).status,
      401,
    );

    // 6. Legacy telegram_user_id fallback (user_id=NULL, TG-only with no email row) -> 200.
    await ensureUser(env, '503', 'en');
    const legacyCookieVal = 'l'.repeat(43);
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, approved_at, metadata, user_id, telegram_user_id, auth_method)
         VALUES(?, ?, 'approved', ?, ?, ?, ?, '{}', NULL, '503', 'telegram')`,
      )
      .run(await hash(legacyCookieVal), await hash('legacy-req'), future, future, past, past);
    const legacyRubric = await request('/api/rubric', {
      cookie: `ritm_browser=${legacyCookieVal}`,
    });
    assert.equal(legacyRubric.status, 200);
    const legacyProfile = await testJson(
      await request('/api/profile', { cookie: `ritm_browser=${legacyCookieVal}` }),
    );
    assert.equal(legacyProfile.id, '503');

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
    assert.equal((await testJson(unverifiedProfile)).emailVerified, false);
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
        `INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, approved_at, metadata, user_id, auth_method)
         VALUES(?, ?, 'approved', ?, ?, ?, ?, '{}', ?, 'telegram')`,
      )
      .run(
        await hash(tgOnEmailCookieVal),
        await hash('tg-on-unverified-req'),
        future,
        future,
        past,
        past,
        emailUser.id,
      );
    assert.equal(
      (await request('/api/rubric', { cookie: `ritm_browser=${tgOnEmailCookieVal}` })).status,
      200,
    );

    // 9. Deleted user with active approved session -> 403 'Account is not available.' (not 401).
    sqlite.prepare('DELETE FROM users WHERE id=?').run(emailUser.id);
    const deletedRes = await request('/api/rubric', { cookie: emailCookie });
    assert.equal(deletedRes.status, 403);
    assert.equal((await testJson(deletedRes)).error, 'Account is not available.');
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
    'revokes Telegram-linked sessions on unlink and prevents reattach races',
    testTelegramUnlinkRevokesSessionsAndPreventsReattach,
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
  test(
    'allows Telegram link status polling beyond the recent-auth window',
    testTelegramLinkStatusPollingWorksBeyondRecentAuthWindow,
  );
  test(
    'rejects missing accounts during OAuth authorization code exchange and refresh rotation',
    testOAuthRejectsMissingAccountOnCodeAndRefresh,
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
    'revokes claimed pending Telegram login sessions on password reset',
    testPasswordResetRevokesClaimedPendingTelegramLogin,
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
