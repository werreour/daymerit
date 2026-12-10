import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../src/server/core/crypto.js';
import { RECENT_AUTH_SECONDS } from '../src/server/core/session.js';
import type { Env } from '../src/server/core/types.js';
import { BotStore } from '../src/server/models/bot.js';
import { TargetStore } from '../src/server/models/targets.js';
import { emailCopy } from '../src/server/use-cases/auth/email-copy.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import { Calendar } from '../src/server/use-cases/calendar.js';
import { pkceS256Challenge } from '../src/server/use-cases/oauth/validation.js';
import {
  ACCOUNT_DELETE_CONFIRMATION_PHRASES,
  accountDeleteConfirmationPhrase,
  deleteAccountResponseSchema,
  emailInspectResponseSchema,
  isValidAccountDeleteConfirmation,
} from '../src/shared/account-api.js';
import { SUPPORTED_LANGUAGES } from '../src/shared/i18n/languages.js';
import {
  cookie,
  fixture,
  issueTestMcpAccess,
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

  async function linkTelegramToAccount(sessionCookie: string, telegramId: string) {
    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await testJson(started);
    assert.equal((await inspectTelegramAuth(env, challenge, telegramId)).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, challenge, telegramId, 'approve')).status,
      'approved',
    );
  }

  return {
    env,
    sqlite,
    emails,
    resetRateLimits,
    request,
    rawPost,
    form,
    registerEmailAccount,
    loginWithTelegram,
    linkTelegramToAccount,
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

describe('account lifecycle: remove email, change email, and delete account', () => {
  test('remove email requires recent auth and linked Telegram, clears email challenges, and preserves caller session', async () => {
    const {
      sqlite,
      emails,
      resetRateLimits,
      request,
      registerEmailAccount,
      linkTelegramToAccount,
    } = createHarness();
    try {
      const password = 'remove-email-password-123';
      const primary = await registerEmailAccount('remove-me@example.test', password);

      // Cannot remove email when Telegram is not linked.
      const withoutTelegram = await request('/api/account/email', {
        method: 'DELETE',
        cookie: primary.sessionCookie,
      });
      assert.equal(withoutTelegram.status, 409);

      // Link Telegram and create a second email session + pending email challenge.
      await linkTelegramToAccount(primary.sessionCookie, '7101');
      const secondLogin = await request('/api/auth/login', {
        method: 'POST',
        data: { email: 'remove-me@example.test', password },
      });
      assert.equal(secondLogin.status, 200);
      const otherEmailCookie = cookie(secondLogin);

      resetRateLimits();
      const pendingChange = await request('/api/account/email/change', {
        method: 'POST',
        cookie: primary.sessionCookie,
        data: { email: 'pending-new@example.test', language: 'en' },
      });
      assert.equal(pendingChange.status, 202);
      const staleChangeToken = tokenFrom(emails.at(-1)?.text ?? '');

      // Stale session is rejected before removal.
      const staleTime = Math.floor(Date.now() / 1000) - RECENT_AUTH_SECONDS - 60;
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(staleTime, primary.user.id);
      const staleAttempt = await request('/api/account/email', {
        method: 'DELETE',
        cookie: primary.sessionCookie,
      });
      assert.equal(staleAttempt.status, 401);

      // Restore recent auth on caller session and remove email.
      const now = Math.floor(Date.now() / 1000);
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(now, primary.user.id);
      const removed = await request('/api/account/email', {
        method: 'DELETE',
        cookie: primary.sessionCookie,
      });
      assert.equal(removed.status, 200);
      const updatedProfile = await testJson(removed);
      assert.equal(updatedProfile.email, null);
      assert.equal(updatedProfile.emailVerified, false);
      assert.equal(updatedProfile.telegram?.id, '7101');

      // Caller's originally-email session keeps working without triggering verifiedEmailSession 403.
      assert.equal((await request('/api/events', { cookie: primary.sessionCookie })).status, 200);
      assert.equal(
        (
          await request('/api/profile', {
            method: 'PATCH',
            cookie: primary.sessionCookie,
            data: { language: 'de' },
          })
        ).status,
        200,
      );

      // Other email sessions and pending email challenges are revoked/deleted.
      assert.equal((await request('/api/events', { cookie: otherEmailCookie })).status, 401);
      assert.equal(
        sqlite.prepare('SELECT hash FROM email_challenges WHERE user_id=?').all(primary.user.id)
          .length,
        0,
      );
      assert.equal(
        (
          await request('/api/auth/email/inspect', {
            method: 'POST',
            data: { token: staleChangeToken },
          })
        ).status,
        410,
      );

      // Old email login fails and Telegram cannot now be disconnected (only sign-in method left).
      assert.equal(
        (
          await request('/api/auth/login', {
            method: 'POST',
            data: { email: 'remove-me@example.test', password },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await request('/api/account/telegram', {
            method: 'DELETE',
            cookie: primary.sessionCookie,
          })
        ).status,
        400,
      );
    } finally {
      sqlite.close();
    }
  });

  test('concurrent remove-email and unlink-telegram race never leaves zero auth methods in either direction', async () => {
    // Direction 1: unlink-telegram wins while remove-email is in flight.
    {
      const { env, sqlite, request, registerEmailAccount, linkTelegramToAccount } = createHarness();
      try {
        const account = await registerEmailAccount(
          'race-dir1@example.test',
          'race-dir1-password-123',
        );
        await linkTelegramToAccount(account.sessionCookie, '7201');
        const restore = interceptNextBatch(env, () => {
          sqlite
            .prepare("DELETE FROM linked_accounts WHERE provider='telegram' AND user_id=?")
            .run(account.user.id);
        });
        let response: Response;
        let intercepted = false;
        try {
          response = await request('/api/account/email', {
            method: 'DELETE',
            cookie: account.sessionCookie,
          });
        } finally {
          intercepted = restore();
        }
        assert.equal(intercepted, true);
        assert.equal(response.status, 409);
        const remainingEmail = sqlite
          .prepare('SELECT email FROM account_emails WHERE user_id=?')
          .get(account.user.id);
        assert.equal(sqlRow(remainingEmail).email, 'race-dir1@example.test');
      } finally {
        sqlite.close();
      }
    }

    // Direction 2: remove-email wins while unlink-telegram is in flight.
    {
      const { env, sqlite, request, registerEmailAccount, linkTelegramToAccount } = createHarness();
      try {
        const account = await registerEmailAccount(
          'race-dir2@example.test',
          'race-dir2-password-123',
        );
        await linkTelegramToAccount(account.sessionCookie, '7202');
        const restore = interceptNextBatch(env, () => {
          sqlite.prepare('DELETE FROM account_emails WHERE user_id=?').run(account.user.id);
        });
        let response: Response;
        let intercepted = false;
        try {
          response = await request('/api/account/telegram', {
            method: 'DELETE',
            cookie: account.sessionCookie,
          });
        } finally {
          intercepted = restore();
        }
        assert.equal(intercepted, true);
        assert.equal(response.status, 409);
        const remainingTelegram = sqlite
          .prepare(
            "SELECT provider_id FROM linked_accounts WHERE provider='telegram' AND user_id=?",
          )
          .get(account.user.id);
        assert.equal(sqlRow(remainingTelegram).provider_id, '7202');
      } finally {
        sqlite.close();
      }
    }
  });

  test('change email end-to-end: validates preconditions, hides taken addresses, swaps atomically, invalidates stale challenges, and handles races', async () => {
    const {
      env,
      sqlite,
      emails,
      resetRateLimits,
      request,
      rawPost,
      registerEmailAccount,
      loginWithTelegram,
    } = createHarness();
    try {
      // Localized change_email copy exists and is non-empty for all 10 locales.
      for (const code of SUPPORTED_LANGUAGES) {
        const copy = emailCopy(code, 'change_email');
        assert.ok(copy.subject.length > 0, `change_email subject in ${code}`);
        assert.ok(copy.intro.length > 0, `change_email intro in ${code}`);
        assert.ok(copy.footer.length > 0, `change_email footer in ${code}`);
      }

      // Telegram-only account (no verified email) cannot use change-email endpoint.
      const tgOnly = await loginWithTelegram('7301');
      assert.equal(
        (
          await request('/api/account/email/change', {
            method: 'POST',
            cookie: tgOnly.sessionCookie,
            data: { email: 'tg-change@example.test', language: 'en' },
          })
        ).status,
        409,
      );

      const password = 'change-email-password-123';
      const alice = await registerEmailAccount('alice-old@example.test', password);
      await registerEmailAccount('taken-by-bob@example.test', 'bob-password-123');

      // Same-as-current email rejected.
      assert.equal(
        (
          await request('/api/account/email/change', {
            method: 'POST',
            cookie: alice.sessionCookie,
            data: { email: 'ALICE-OLD@example.test', language: 'en' },
          })
        ).status,
        400,
      );

      // Anti-enumeration: target email already owned by another account returns 202 without sending mail.
      resetRateLimits();
      const countBeforeTaken = emails.length;
      const takenResponse = await request('/api/account/email/change', {
        method: 'POST',
        cookie: alice.sessionCookie,
        data: { email: 'taken-by-bob@example.test', language: 'en' },
      });
      assert.equal(takenResponse.status, 202);
      assert.equal(emails.length, countBeforeTaken);

      // Start first change request (will become stale), then start second change request.
      resetRateLimits();
      const firstChange = await request('/api/account/email/change', {
        method: 'POST',
        cookie: alice.sessionCookie,
        data: { email: 'alice-mid@example.test', language: 'de' },
      });
      assert.equal(firstChange.status, 202);
      assert.equal(emails.at(-1)?.to, 'alice-mid@example.test');
      assert.ok(emails.at(-1)?.text.includes(emailCopy('de', 'change_email').intro));
      const staleToken = tokenFrom(emails.at(-1)?.text ?? '');

      resetRateLimits();
      const secondChange = await request('/api/account/email/change', {
        method: 'POST',
        cookie: alice.sessionCookie,
        data: { email: 'alice-new@example.test', language: 'fr' },
      });
      assert.equal(secondChange.status, 202);
      assert.equal(emails.at(-1)?.to, 'alice-new@example.test');
      assert.ok(emails.at(-1)?.text.includes(emailCopy('fr', 'change_email').intro));
      const activeToken = tokenFrom(emails.at(-1)?.text ?? '');

      // Old email stays active before verification completes.
      const profileBefore = await testJson(
        await request('/api/profile', { cookie: alice.sessionCookie }),
      );
      assert.equal(profileBefore.email, 'alice-old@example.test');

      // Inspect returns purpose='change_email', settingPassword=false, requiresPassword=false, and target email.
      const inspectRes = await request('/api/auth/email/inspect', {
        method: 'POST',
        data: { token: activeToken },
      });
      assert.equal(inspectRes.status, 200);
      const inspected = emailInspectResponseSchema.parse(await inspectRes.json());
      assert.equal(inspected.purpose, 'change_email');
      assert.equal(inspected.language, 'fr');
      assert.equal(inspected.settingPassword, false);
      assert.equal(inspected.requiresPassword, false);
      assert.equal(inspected.salt, '');
      assert.equal(inspected.email, 'alice-new@example.test');

      // Completion requires a recent session (rejects missing or stale sessions with 401).
      const missingSession = await rawPost('/api/auth/email/complete', { token: activeToken });
      assert.equal(missingSession.status, 401);
      assert.equal(
        (await testJson(missingSession)).error,
        'Sign in again before changing linked accounts.',
      );

      const staleTimestamp = Math.floor(Date.now() / 1000) - RECENT_AUTH_SECONDS - 60;
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(staleTimestamp, alice.user.id);
      const staleSession = await rawPost(
        '/api/auth/email/complete',
        { token: activeToken },
        alice.sessionCookie,
      );
      assert.equal(staleSession.status, 401);
      assert.equal(
        (await testJson(staleSession)).error,
        'Sign in again before changing linked accounts.',
      );
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(Math.floor(Date.now() / 1000), alice.user.id);

      const passwordRowBefore = sqlRow(
        sqlite
          .prepare(
            'SELECT password_hash, salt, password_scheme FROM account_emails WHERE user_id=?',
          )
          .get(alice.user.id),
      );

      // Complete change cleanly in 1 click without clientHash when recent session is present.
      const secondAliceLogin = await request('/api/auth/login', {
        method: 'POST',
        data: { email: 'alice-old@example.test', password },
      });
      assert.equal(secondAliceLogin.status, 200);
      const otherAliceCookie = cookie(secondAliceLogin);

      const originalApprovedAt = Math.floor(Date.now() / 1000) - 600;
      const callerCookieHash = await hash(alice.sessionCookie.slice('ritm_browser='.length));
      sqlite
        .prepare(
          "UPDATE browser_sessions SET approved_at=?, auth_method='telegram' WHERE cookie_hash=?",
        )
        .run(originalApprovedAt, callerCookieHash);

      const completed = await rawPost(
        '/api/auth/email/complete',
        { token: activeToken },
        alice.sessionCookie,
      );
      assert.equal(completed.status, 200);
      const completedBody = await testJson(completed);
      assert.equal(completedBody.status, 'approved');
      assert.equal(completedBody.user.email, 'alice-new@example.test');
      assert.equal(completedBody.user.emailVerified, true);
      const refreshedCookie = cookie(completed);

      // Rotated session preserves original approved_at and auth_method (cannot extend step-up window)
      // and revokes all other sessions for the account.
      const rotatedCookieHash = await hash(refreshedCookie.slice('ritm_browser='.length));
      const rotatedSessionRow = sqlRow(
        sqlite
          .prepare('SELECT approved_at, auth_method FROM browser_sessions WHERE cookie_hash=?')
          .get(rotatedCookieHash),
      );
      assert.equal(Number(rotatedSessionRow.approved_at), originalApprovedAt);
      assert.equal(rotatedSessionRow.auth_method, 'telegram');
      assert.equal((await request('/api/events', { cookie: refreshedCookie })).status, 200);
      assert.equal((await request('/api/events', { cookie: otherAliceCookie })).status, 401);
      assert.equal((await request('/api/events', { cookie: alice.sessionCookie })).status, 401);

      const currentEmailLimitRow = sqlite
        .prepare('SELECT count FROM request_limits WHERE key=?')
        .get(await hash('auth-email:alice-old@example.test'));
      assert.ok(Number(sqlRow(currentEmailLimitRow).count) >= 1);

      const passwordRowAfter = sqlRow(
        sqlite
          .prepare(
            'SELECT password_hash, salt, password_scheme FROM account_emails WHERE user_id=?',
          )
          .get(alice.user.id),
      );
      assert.deepEqual(passwordRowAfter, passwordRowBefore);

      // Replaying active or stale token fails with 410.
      assert.equal(
        (await rawPost('/api/auth/email/complete', { token: activeToken }, refreshedCookie)).status,
        410,
      );
      assert.equal(
        (await rawPost('/api/auth/email/complete', { token: staleToken }, refreshedCookie)).status,
        410,
      );

      // Login works with new email + existing password; old email is rejected.
      assert.equal(
        (
          await request('/api/auth/login', {
            method: 'POST',
            data: { email: 'alice-new@example.test', password },
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await request('/api/auth/login', {
            method: 'POST',
            data: { email: 'alice-old@example.test', password },
          })
        ).status,
        401,
      );

      // Duplicate-email race: another account claims the target address right before DB.batch.
      resetRateLimits();
      const raceChange = await request('/api/account/email/change', {
        method: 'POST',
        cookie: refreshedCookie,
        data: { email: 'raced-target@example.test', language: 'en' },
      });
      assert.equal(raceChange.status, 202);
      const raceToken = tokenFrom(emails.at(-1)?.text ?? '');

      const now = Math.floor(Date.now() / 1000);
      const restore = interceptNextBatch(env, () => {
        sqlite.prepare('INSERT INTO users(id) VALUES(?)').run('racer-user');
        sqlite
          .prepare(
            "INSERT INTO account_emails(user_id, email, password_hash, salt, created_at, verified_at, password_scheme) VALUES(?, ?, 'h', 's', ?, ?, 'pbkdf2-hmac-v1')",
          )
          .run('racer-user', 'raced-target@example.test', now, now);
      });
      let racedResponse: Response;
      let intercepted = false;
      try {
        racedResponse = await rawPost(
          '/api/auth/email/complete',
          { token: raceToken },
          refreshedCookie,
        );
      } finally {
        intercepted = restore();
      }
      assert.equal(intercepted, true);
      assert.equal(racedResponse.status, 409);
      const currentAliceEmail = sqlRow(
        sqlite.prepare('SELECT email FROM account_emails WHERE user_id=?').get(alice.user.id),
      ).email;
      assert.equal(currentAliceEmail, 'alice-new@example.test');
    } finally {
      sqlite.close();
    }
  });

  test('legacy-scrypt change_email still requires setting a new pbkdf2 password and other purposes keep requiresPassword=true', async () => {
    const { sqlite, emails, resetRateLimits, request, rawPost, registerEmailAccount } =
      createHarness();
    try {
      const legacy = await registerEmailAccount('legacy-old@example.test', 'initial-pass-123');
      sqlite
        .prepare("UPDATE account_emails SET password_scheme='legacy-scrypt' WHERE user_id=?")
        .run(legacy.user.id);

      resetRateLimits();
      const started = await request('/api/account/email/change', {
        method: 'POST',
        cookie: legacy.sessionCookie,
        data: { email: 'legacy-new@example.test', language: 'en' },
      });
      assert.equal(started.status, 202);
      const changeToken = tokenFrom(emails.at(-1)?.text ?? '');

      const inspectRes = await request('/api/auth/email/inspect', {
        method: 'POST',
        data: { token: changeToken },
      });
      assert.equal(inspectRes.status, 200);
      const inspected = emailInspectResponseSchema.parse(await inspectRes.json());
      assert.equal(inspected.purpose, 'change_email');
      assert.equal(inspected.settingPassword, true);
      assert.equal(inspected.requiresPassword, true);
      assert.match(inspected.salt, /^[a-f0-9]{32}$/);
      assert.equal(inspected.email, 'legacy-new@example.test');

      // Omitting clientHash fails for legacy-scrypt accounts.
      const withoutPassword = await rawPost(
        '/api/auth/email/complete',
        { token: changeToken },
        legacy.sessionCookie,
      );
      assert.equal(withoutPassword.status, 400);

      // Completing with a new pbkdf2 password migrates password_scheme and swaps email.
      const upgradedPassword = 'upgraded-pbkdf2-password-123';
      const completed = await request('/api/auth/email/complete', {
        method: 'POST',
        cookie: legacy.sessionCookie,
        data: { token: changeToken, password: upgradedPassword },
      });
      assert.equal(completed.status, 200);
      const completedBody = await testJson(completed);
      assert.equal(completedBody.user.email, 'legacy-new@example.test');
      assert.equal(
        sqlRow(
          sqlite
            .prepare('SELECT password_scheme FROM account_emails WHERE user_id=?')
            .get(legacy.user.id),
        ).password_scheme,
        'pbkdf2-hmac-v1',
      );
      assert.equal(
        (
          await request('/api/auth/login', {
            method: 'POST',
            data: { email: 'legacy-new@example.test', password: upgradedPassword },
          })
        ).status,
        200,
      );

      // Registration and reset challenges keep requiresPassword=true.
      resetRateLimits();
      assert.equal(
        (
          await request('/api/auth/register', {
            method: 'POST',
            data: { email: 'fresh-reg@example.test', language: 'en' },
          })
        ).status,
        202,
      );
      const regToken = tokenFrom(emails.at(-1)?.text ?? '');
      const regInspect = emailInspectResponseSchema.parse(
        await (
          await request('/api/auth/email/inspect', { method: 'POST', data: { token: regToken } })
        ).json(),
      );
      assert.equal(regInspect.purpose, 'register');
      assert.equal(regInspect.settingPassword, true);
      assert.equal(regInspect.requiresPassword, true);

      resetRateLimits();
      assert.equal(
        (
          await request('/api/auth/forgot-password', {
            method: 'POST',
            data: { email: 'legacy-new@example.test', language: 'en' },
          })
        ).status,
        202,
      );
      const resetToken = tokenFrom(emails.at(-1)?.text ?? '');
      const resetInspect = emailInspectResponseSchema.parse(
        await (
          await request('/api/auth/email/inspect', { method: 'POST', data: { token: resetToken } })
        ).json(),
      );
      assert.equal(resetInspect.purpose, 'reset');
      assert.equal(resetInspect.settingPassword, true);
      assert.equal(resetInspect.requiresPassword, true);
    } finally {
      sqlite.close();
    }
  });

  test('delete account validates confirmation phrases across all 10 locales, requires recent auth, purges every tenant table, and fails closed', async () => {
    // Shared confirmation phrase helpers cover all 10 locales, case-insensitive and trimmed.
    for (const code of SUPPORTED_LANGUAGES) {
      const phrase = accountDeleteConfirmationPhrase(code);
      assert.equal(phrase, ACCOUNT_DELETE_CONFIRMATION_PHRASES[code]);
      assert.equal(isValidAccountDeleteConfirmation(`  ${phrase.toUpperCase()}  `), true);
    }
    assert.equal(isValidAccountDeleteConfirmation('delete my account'), true);
    assert.equal(isValidAccountDeleteConfirmation('DELETE MY ACCOUNT'), true);
    assert.equal(isValidAccountDeleteConfirmation('wrong phrase'), false);
    assert.equal(isValidAccountDeleteConfirmation(''), false);

    const {
      env,
      sqlite,
      emails,
      resetRateLimits,
      request,
      form,
      registerEmailAccount,
      linkTelegramToAccount,
      loginWithTelegram,
    } = createHarness();
    try {
      const password = 'delete-me-password-123';
      const victim = await registerEmailAccount('victim@example.test', password);
      const bystander = await registerEmailAccount('bystander@example.test', 'bystander-pass-123');
      await linkTelegramToAccount(victim.sessionCookie, '7401');
      await linkTelegramToAccount(bystander.sessionCookie, '7402');

      // Seed every tenant-scoped table for BOTH victim and bystander.
      const now = Math.floor(Date.now() / 1000);
      for (const account of [
        {
          user: victim.user,
          cookie: victim.sessionCookie,
          tg: '7401',
          email: 'victim@example.test',
        },
        {
          user: bystander.user,
          cookie: bystander.sessionCookie,
          tg: '7402',
          email: 'bystander@example.test',
        },
      ]) {
        const createdEvent = await request('/api/events', {
          method: 'POST',
          cookie: account.cookie,
          data: {
            id: `evt-${account.tg}`,
            date: '2026-12-10',
            time: '10:00',
            title: 'Tracked work',
            points: 8,
            context: 'ctx',
            description: 'desc',
          },
        });
        assert.equal(createdEvent.status, 201);
        const savedTarget = await request('/api/profile', {
          method: 'PATCH',
          cookie: account.cookie,
          data: { target: { period: 'day', points: 25 } },
        });
        assert.equal(savedTarget.status, 200);
        sqlite
          .prepare(
            'INSERT INTO bot_threads(id, chat_id, language, summary, user_id) VALUES(?, ?, ?, ?, ?)',
          )
          .run(`thread-${account.tg}`, account.tg, 'en', 'Summary', account.user.id);
        sqlite
          .prepare(
            'INSERT INTO bot_turns(id, chat_id, user_id, user_text, thread_id) VALUES(?, ?, ?, ?, ?)',
          )
          .run(
            `turn-${account.tg}`,
            account.tg,
            account.user.id,
            'Logged run',
            `thread-${account.tg}`,
          );
        sqlite.prepare('INSERT INTO bot_operations(id, arguments, result) VALUES(?, ?, ?)').run(
          `op-${account.tg}`,
          JSON.stringify({
            userId: account.user.id,
            name: 'add_event',
            args: { title: 'Tracked work' },
          }),
          JSON.stringify({ event: { id: `evt-${account.tg}` } }),
        );
        sqlite
          .prepare('INSERT INTO mcp_tokens(id, user_id, token_hash, name) VALUES(?, ?, ?, ?)')
          .run(`mcp-${account.tg}`, account.user.id, `hash-${account.tg}`, 'Legacy token');
        sqlite
          .prepare(
            'INSERT INTO email_challenges(hash, purpose, email, user_id, language, expires_at, created_at, password_salt) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            `pre-reg-${account.tg}`,
            'register',
            account.email,
            null,
            'en',
            now + 3600,
            now,
            '00112233445566778899aabbccddeeff',
          );
        sqlite
          .prepare(
            "INSERT INTO browser_sessions(cookie_hash, request_hash, status, pending_until, expires_at, created_at, telegram_user_id, metadata, purpose) VALUES(?, ?, 'pending', ?, ?, ?, ?, '{}', 'login')",
          )
          .run(
            `pending-tg-cookie-${account.tg}`,
            `pending-tg-req-${account.tg}`,
            now + 600,
            now + 3600,
            now,
            account.tg,
          );
      }

      // Seed OAuth client, active access+refresh tokens, and unused authorization code for victim & bystander.
      const victimMcp = await issueTestMcpAccess(env, victim.user.id);
      const bystanderMcp = await issueTestMcpAccess(env, bystander.user.id);
      const victimRefresh = `rrt_${'v'.repeat(43)}`;
      sqlite
        .prepare(
          "INSERT INTO oauth_tokens(hash, grant_id, kind, expires_at) VALUES(?, ?, 'refresh', ?)",
        )
        .run(await hash(victimRefresh), victimMcp.id, now + 3600);
      const registeredClient = await request('/oauth/register', {
        method: 'POST',
        data: {
          client_name: 'Delete Test Client',
          redirect_uris: ['https://client.test/cb'],
          token_endpoint_auth_method: 'none',
        },
      });
      assert.equal(registeredClient.status, 201);
      const clientId = (await testJson(registeredClient)).client_id;
      const verifier = 'v'.repeat(43);
      const pkce = await pkceS256Challenge(verifier);
      const consentRes = await request('/api/oauth/consent', {
        method: 'POST',
        cookie: victim.sessionCookie,
        data: {
          client_id: clientId,
          redirect_uri: 'https://client.test/cb',
          response_type: 'code',
          code_challenge: pkce,
          code_challenge_method: 'S256',
          scope: 'calendar:read',
          state: 'del-state',
          resource: `${origin}/mcp`,
          decision: 'approve',
        },
      });
      assert.equal(consentRes.status, 200);
      const victimAuthCode =
        new URL((await testJson(consentRes)).redirect).searchParams.get('code') ?? '';
      assert.ok(victimAuthCode);

      // Seed a pending change_email challenge and pending Telegram link session for victim.
      resetRateLimits();
      assert.equal(
        (
          await request('/api/account/email/change', {
            method: 'POST',
            cookie: victim.sessionCookie,
            data: { email: 'victim-next@example.test', language: 'en' },
          })
        ).status,
        202,
      );
      assert.ok(emails.at(-1)?.text);
      assert.equal(
        (
          await request('/api/account/telegram', {
            method: 'POST',
            cookie: victim.sessionCookie,
            data: {},
          })
        ).status,
        200,
      );

      // Wrong confirmation phrase rejected (400).
      assert.equal(
        (
          await request('/api/account', {
            method: 'DELETE',
            cookie: victim.sessionCookie,
            data: { confirmation: 'delete' },
          })
        ).status,
        400,
      );

      // Stale session rejected (401).
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(now - RECENT_AUTH_SECONDS - 60, victim.user.id);
      const staleDelete = await request('/api/account', {
        method: 'DELETE',
        cookie: victim.sessionCookie,
        data: { confirmation: 'delete my account' },
      });
      assert.equal(staleDelete.status, 401);
      sqlite
        .prepare('UPDATE browser_sessions SET approved_at=? WHERE user_id=?')
        .run(now, victim.user.id);

      // Delete account using a localized confirmation phrase (Ukrainian, mixed case + whitespace).
      const deleted = await request('/api/account', {
        method: 'DELETE',
        cookie: victim.sessionCookie,
        data: { confirmation: `  ${accountDeleteConfirmationPhrase('uk').toUpperCase()}  ` },
      });
      assert.equal(deleted.status, 200);
      assert.deepEqual(deleteAccountResponseSchema.parse(await deleted.json()), { ok: true });
      const clearedCookie = deleted.headers.get('Set-Cookie') ?? '';
      assert.match(clearedCookie, /ritm_browser=/);
      assert.match(clearedCookie, /Max-Age=0/);

      // Verify ZERO orphan rows remain across ALL 18 tenant-scoped tables for victim.
      const countFor = (query: string, ...params: string[]) =>
        Number(sqlRow(sqlite.prepare(query).get(...params)).n);

      assert.equal(countFor('SELECT COUNT(*) AS n FROM users WHERE id=?', victim.user.id), 0);
      assert.equal(countFor('SELECT COUNT(*) AS n FROM events WHERE user_id=?', victim.user.id), 0);
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_daily_summaries WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor(
          'SELECT COUNT(*) AS n FROM user_monthly_summaries WHERE user_id=?',
          victim.user.id,
        ),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_rubrics WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_revisions WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_targets WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM account_emails WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM linked_accounts WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor(
          'SELECT COUNT(*) AS n FROM browser_sessions WHERE user_id=? OR target_user_id=? OR telegram_user_id=?',
          victim.user.id,
          victim.user.id,
          '7401',
        ),
        0,
      );
      assert.equal(
        countFor(
          'SELECT COUNT(*) AS n FROM email_challenges WHERE user_id=? OR email=?',
          victim.user.id,
          'victim@example.test',
        ),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM oauth_grants WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM oauth_tokens WHERE grant_id=?', victimMcp.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM oauth_codes WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM mcp_tokens WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor(
          "SELECT COUNT(*) AS n FROM bot_operations WHERE json_extract(arguments, '$.userId') = ?",
          victim.user.id,
        ),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM bot_turns WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM bot_threads WHERE user_id=?', victim.user.id),
        0,
      );

      // Bystander account rows across every table remain completely intact.
      assert.equal(countFor('SELECT COUNT(*) AS n FROM users WHERE id=?', bystander.user.id), 1);
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM events WHERE user_id=?', bystander.user.id),
        1,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_targets WHERE user_id=?', bystander.user.id),
        1,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM oauth_tokens WHERE grant_id=?', bystanderMcp.id),
        1,
      );
      assert.equal(
        countFor(
          "SELECT COUNT(*) AS n FROM bot_operations WHERE json_extract(arguments, '$.userId') = ?",
          bystander.user.id,
        ),
        1,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM bot_turns WHERE user_id=?', bystander.user.id),
        1,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM bot_threads WHERE user_id=?', bystander.user.id),
        1,
      );
      assert.equal((await request('/api/events', { cookie: bystander.sessionCookie })).status, 200);

      // Old victim cookie, MCP access token, OAuth refresh token, and OAuth code are immediately rejected.
      assert.equal((await request('/api/events', { cookie: victim.sessionCookie })).status, 401);
      assert.equal((await request('/api/profile', { cookie: victim.sessionCookie })).status, 401);
      const mcpAfterDelete = await request('/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${victimMcp.token}` },
        data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      });
      assert.equal(mcpAfterDelete.status, 401);
      const refreshAfterDelete = await form('/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: victimRefresh,
        client_id: victimMcp.id,
      });
      assert.equal(refreshAfterDelete.status, 400);
      const codeAfterDelete = await form('/oauth/token', {
        grant_type: 'authorization_code',
        code: victimAuthCode,
        client_id: clientId,
        redirect_uri: 'https://client.test/cb',
        code_verifier: verifier,
        resource: `${origin}/mcp`,
      });
      assert.equal(codeAfterDelete.status, 400);

      // Concurrent writes targeting the deleted account fail closed and never resurrect rows.
      const deletedCalendar = new Calendar(env, victim.user.id);
      await assert.rejects(
        deletedCalendar.createActivity({
          id: 'ghost-event',
          date: '2026-12-10',
          time: '11:00',
          title: 'Ghost',
          points: 3,
          context: '',
          description: '',
        }),
        { status: 403 },
      );
      await assert.rejects(
        new TargetStore(env, victim.user.id).save({ period: 'day', points: 10 }),
        { status: 409 },
      );
      await assert.rejects(
        new BotStore(env, victim.user.id).createOrReadTurn('ghost-turn', '7401', 'Ghost turn'),
        { status: 403 },
      );
      assert.equal(countFor('SELECT COUNT(*) AS n FROM events WHERE user_id=?', victim.user.id), 0);
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_revisions WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM user_targets WHERE user_id=?', victim.user.id),
        0,
      );
      assert.equal(
        countFor('SELECT COUNT(*) AS n FROM bot_turns WHERE user_id=?', victim.user.id),
        0,
      );

      // Same email and same Telegram ID can register/sign in fresh with zero residual data.
      const reRegistered = await registerEmailAccount('victim@example.test', 'fresh-pass-123');
      assert.notEqual(reRegistered.user.id, victim.user.id);
      assert.equal(
        (await testJson(await request('/api/events', { cookie: reRegistered.sessionCookie })))
          .events.length,
        0,
      );
      const freshTelegram = await loginWithTelegram('7401');
      assert.equal(
        (await testJson(await request('/api/events', { cookie: freshTelegram.sessionCookie })))
          .events.length,
        0,
      );
    } finally {
      sqlite.close();
    }
  });
});
