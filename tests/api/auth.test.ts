import { expectReply, replies } from '../helpers/replies.js';
import { createHarness } from '../auth-harness.js';
import assert from 'node:assert/strict';
import type { Update } from 'grammy/types';
import { afterAll, describe, test } from 'vitest';
import { HttpError } from '../../src/shared/errors.js';
import { hash } from '../../src/server/core/crypto.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { createTelegramRuntime } from '../../src/server/use-cases/bot/runtime.js';
import { fixture, issueBrowserSession, type RequestOptions } from '../support.js';

describe('Telegram browser auth flow and runtime guards', () => {
  const { env, fetch, sqlite } = fixture();
  const userId = '123';
  const allowedNumericId = Number(userId);
  const base = 'http://127.0.0.1:8766';

  afterAll(() => {
    sqlite.close();
  });

  async function call(path: string, { method = 'GET', data, cookie }: RequestOptions = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        Origin: base,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    return {
      status: response.status,
      data: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    };
  }

  test('binds cookies, replaces pending challenges, enforces inspect/approve/deny rules, and revokes on logout', async () => {
    const first = await call('/api/auth/request', {
      method: 'POST',
      data: { screen: '390 × 844', timezone: 'Europe/Lisbon' },
    });
    assert.equal(first.status, 201);
    const firstRequest = replies.login.parse(first.data);
    assert.equal(firstRequest.status, 'pending');
    assert.ok(firstRequest.botUrl.startsWith('https://t.me/TestBot?start=auth_'));
    assert.equal((await call('/api/events', { cookie: first.cookie })).status, 401);
    const resume = await call('/api/auth/request', {
      method: 'POST',
      data: {},
      cookie: first.cookie,
    });
    assert.notEqual(replies.login.parse(resume.data).botUrl, firstRequest.botUrl);
    assert.notEqual(first.cookie, resume.cookie);
    assert.equal(
      replies.status.parse((await call('/api/auth/status', { cookie: first.cookie })).data).status,
      'expired',
    );
    const active = resume;
    const challenge = new URL(replies.login.parse(active.data).botUrl).searchParams
      .get('start')!
      .slice(5);
    const botPath = `/api/auth/bot/${challenge}`;
    assert.equal(
      (
        await call(`${botPath}/inspect`, {
          method: 'POST',
          data: { userId },
          cookie: active.cookie,
        })
      ).status,
      404,
    );
    await assert.rejects(inspectTelegramAuth(env, challenge, 'not-allowed'), { status: 403 });
    await assert.rejects(decideTelegramAuth(env, challenge, userId, 'approve'), { status: 409 });
    const inspect = await inspectTelegramAuth(env, challenge, userId);
    assert.equal(inspect.status, 'pending');
    await assert.rejects(decideTelegramAuth(env, challenge, '456', 'approve'), {
      status: 409,
    });
    assert.equal(inspect.metadata.screen, undefined);
    assert.equal(inspect.metadata.browserTimezone, undefined);
    const second = await call('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    try {
      assert.notEqual(active.cookie, second.cookie);
      const accept = (cookie: string | undefined, data: unknown) =>
        call('/api/auth/telegram/agreement', { method: 'POST', data, cookie });
      assert.equal((await accept(active.cookie, { termsAccepted: true })).status, 409);
      const approved = await decideTelegramAuth(env, challenge, userId, 'approve');
      assert.equal(approved.status, 'approved');
      assert.equal(
        replies.status.parse((await call('/api/auth/status', { cookie: active.cookie })).data)
          .status,
        'agreement',
      );
      const { agreementId } = replies.options.parse(
        (await call('/api/auth/options', { cookie: active.cookie })).data,
      );
      assert.ok(agreementId);
      assert.equal(
        (await accept(active.cookie, { termsAccepted: true, agreementId: 'different' })).status,
        409,
      );
      assert.equal((await call('/api/profile', { cookie: active.cookie })).status, 401);
      assert.equal((await call('/api/events', { cookie: active.cookie })).status, 401);
      assert.equal((await accept(second.cookie, { termsAccepted: true, agreementId })).status, 409);
      for (const invalid of [{}, { termsAccepted: false }, { termsAccepted: 'true' }]) {
        assert.equal((await accept(active.cookie, invalid)).status, 400);
      }
      assert.equal(sqlite.prepare('SELECT id FROM users').get(), undefined);
      const accepted = await accept(active.cookie, { termsAccepted: true, agreementId });
      assert.equal(accepted.status, 200);
      assert.notEqual(active.cookie, accepted.cookie);
      assert.equal((await accept(active.cookie, { termsAccepted: true, agreementId })).status, 409);
      assert.equal((await call('/api/events', { cookie: active.cookie })).status, 401);
      active.cookie = accepted.cookie;
      assert.equal(
        sqlite
          .prepare(
            "SELECT terms_accepted FROM users JOIN linked_accounts ON user_id=id WHERE provider='telegram' AND provider_id='123'",
          )
          .get()?.terms_accepted,
        1,
      );
      assert.equal(
        (await decideTelegramAuth(env, challenge, userId, 'approve')).status,
        'approved',
      );
      await assert.rejects(decideTelegramAuth(env, challenge, userId, 'deny'), { status: 409 });
      assert.equal(
        replies.status.parse((await call('/api/auth/status', { cookie: active.cookie })).data)
          .status,
        'approved',
      );
      assert.equal((await call('/api/events', { cookie: active.cookie })).status, 200);
      assert.equal((await call('/api/events', { cookie: second.cookie })).status, 401);
      assert.equal(
        (await call('/api/session', { method: 'POST', data: { token: 'obsolete'.repeat(5) } }))
          .status,
        401,
      );
      const secondChallenge = new URL(replies.login.parse(second.data).botUrl).searchParams
        .get('start')!
        .slice(5);
      await inspectTelegramAuth(env, secondChallenge, userId);
      await decideTelegramAuth(env, secondChallenge, userId, 'deny');
      assert.equal(
        replies.status.parse((await call('/api/auth/status', { cookie: second.cookie })).data)
          .status,
        'denied',
      );
    } finally {
      for (const cookie of [active.cookie, second.cookie]) {
        await call('/api/auth/logout', { method: 'POST', data: {}, cookie });
      }
    }
    assert.equal((await call('/api/events', { cookie: active.cookie })).status, 401);
  });

  test('ignores unauthorized senders and group chats while handling approval callbacks, 400 not-modified, transient errors, and 410 expiry', async () => {
    const challenge = 'c'.repeat(43);
    const sent: { method: string; data: Record<string, unknown> }[] = [];
    const telegramFetcher: typeof fetch = async (url, init) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      const method = href.split('/').pop() ?? '';
      const data =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      sent.push({ method, data });
      return Response.json({
        ok: true,
        result: method === 'sendMessage' ? { message_id: 1 } : true,
      });
    };
    const deniedRuntime = createTelegramRuntime({
      token: 'mock',
      allowedIds: [userId],
      fetcher: telegramFetcher,
      services: {
        auth: {
          inspect: () => {
            throw Error('Unauthorized inspect call');
          },
          decide: () => {
            throw Error('Unauthorized decide call');
          },
        },
        account: () => {
          throw Error('Unauthorized account call');
        },
      },
    });
    const unauthorizedUpdates: Update[] = [
      {
        update_id: 98,
        message: {
          message_id: 1,
          date: 1_700_000_000,
          from: { id: -999, is_bot: false, first_name: 'Denied' },
          chat: { id: -999, type: 'private', first_name: 'Denied' },
          text: `/start auth_${challenge}`,
        },
      },
      {
        update_id: 99,
        callback_query: {
          id: 'test',
          chat_instance: 'ci-denied',
          from: { id: -999, is_bot: false, first_name: 'Denied' },
          message: {
            message_id: 1,
            date: 1_700_000_000,
            chat: { id: -999, type: 'private', first_name: 'Denied' },
          },
          data: `auth:approve:${challenge}`,
        },
      },
      {
        update_id: 990,
        message: {
          message_id: 2,
          date: 1_700_000_000,
          from: { id: allowedNumericId + 1, is_bot: false, first_name: 'Other' },
          chat: { id: allowedNumericId + 1, type: 'private', first_name: 'Other' },
          text: `/start auth_${challenge}`,
        },
      },
      {
        update_id: 991,
        message: {
          message_id: 3,
          date: 1_700_000_000,
          from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed' },
          chat: { id: allowedNumericId + 1, type: 'private', first_name: 'Mismatch' },
          text: `/start auth_${challenge}`,
        },
      },
      {
        update_id: 992,
        message: {
          message_id: 4,
          date: 1_700_000_000,
          from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed' },
          chat: { id: -100, type: 'group', title: 'Group' },
          text: `/start auth_${challenge}`,
        },
      },
    ];
    for (const update of unauthorizedUpdates) {
      await deniedRuntime.handle(update);
    }
    assert.equal(sent.length, 0);

    const allowedRuntime = createTelegramRuntime({
      token: 'mock',
      allowedIds: [userId],
      fetcher: telegramFetcher,
      services: {
        auth: {
          inspect: async () => ({
            purpose: 'login',
            status: 'pending',
            createdAt: Date.now(),
            metadata: { host: 'localhost', screen: '390 × 844' },
          }),
          decide: async () => ({ status: 'approved' }),
        },
        account: () => {
          throw Error('Auth flow must not resolve or register account before consent');
        },
      },
    });
    await allowedRuntime.handle({
      update_id: 100,
      message: {
        message_id: 5,
        date: 1_700_000_000,
        from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed', language_code: 'en' },
        chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
        text: `/start auth_${challenge}`,
      },
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.method, 'sendMessage');
    assert.ok(sent[0]?.data.reply_markup);

    await allowedRuntime.handle({
      update_id: 101,
      callback_query: {
        id: 'cb-approve',
        chat_instance: 'ci-allowed',
        from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed', language_code: 'en' },
        message: {
          message_id: 5,
          date: 1_700_000_000,
          chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
        },
        data: `auth:approve:${challenge}`,
      },
    });
    assert.equal(sent.length, 3);
    assert.equal(sent[1]?.method, 'answerCallbackQuery');
    assert.equal(sent[2]?.method, 'editMessageReplyMarkup');
    assert.deepEqual(sent[2]?.data.reply_markup, { inline_keyboard: [] });

    // Telegram 400 ("message is not modified") on keyboard removal must not fail an approved callback.
    const sentOnNotModified: string[] = [];
    const bestEffortRuntime = createTelegramRuntime({
      token: 'mock',
      allowedIds: [userId],
      fetcher: async (url) => {
        const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
        const method = href.split('/').pop() ?? '';
        sentOnNotModified.push(method);
        if (method === 'editMessageReplyMarkup') {
          return Response.json({
            ok: false,
            error_code: 400,
            description: 'Bad Request: message is not modified',
          });
        }
        return Response.json({ ok: true, result: true });
      },
      services: {
        auth: {
          inspect: async () => ({
            purpose: 'login',
            status: 'pending',
            createdAt: Date.now(),
            metadata: { host: 'localhost' },
          }),
          decide: async () => ({ status: 'approved' }),
        },
        account: () => {
          throw Error('Auth callback must not resolve account');
        },
      },
    });
    await bestEffortRuntime.handle({
      update_id: 102,
      callback_query: {
        id: 'cb-approve-not-modified',
        chat_instance: 'ci-allowed',
        from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed', language_code: 'en' },
        message: {
          message_id: 5,
          date: 1_700_000_000,
          chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
        },
        data: `auth:approve:${challenge}`,
      },
    });
    assert.deepEqual(sentOnNotModified, ['answerCallbackQuery', 'editMessageReplyMarkup']);

    // Non-4xx errors (lease loss, transient DB / 5xx) must rethrow with zero outbound Telegram sends.
    const sentOnTransient: string[] = [];
    for (const thrown of [
      new Error('Telegram delivery lease was lost.'),
      new HttpError('Database temporarily unavailable.', 503),
    ]) {
      const failingRuntime = createTelegramRuntime({
        token: 'mock',
        allowedIds: [userId],
        fetcher: async (url) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          sentOnTransient.push(href.split('/').pop() ?? '');
          return Response.json({ ok: true, result: true });
        },
        services: {
          auth: {
            inspect: async () => {
              throw thrown;
            },
            decide: async () => {
              throw thrown;
            },
          },
          account: () => {
            throw Error('Auth flow must not resolve account');
          },
        },
      });
      await assert.rejects(
        failingRuntime.handle({
          update_id: 103,
          message: {
            message_id: 6,
            date: 1_700_000_000,
            from: {
              id: allowedNumericId,
              is_bot: false,
              first_name: 'Allowed',
              language_code: 'en',
            },
            chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
            text: `/start auth_${challenge}`,
          },
        }),
        (err) => err === thrown,
      );
      await assert.rejects(
        failingRuntime.handle({
          update_id: 104,
          callback_query: {
            id: 'cb-transient',
            chat_instance: 'ci-allowed',
            from: {
              id: allowedNumericId,
              is_bot: false,
              first_name: 'Allowed',
              language_code: 'en',
            },
            message: {
              message_id: 6,
              date: 1_700_000_000,
              chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
            },
            data: `auth:approve:${challenge}`,
          },
        }),
        (err) => err === thrown,
      );
    }
    assert.equal(sentOnTransient.length, 0, 'No outbound Telegram calls on lease loss or 5xx');

    // Intended 4xx HttpError (e.g. 410 expired) still replies cleanly to the user.
    const sentOnExpired: { method: string; body: string }[] = [];
    const expiredRuntime = createTelegramRuntime({
      token: 'mock',
      allowedIds: [userId],
      fetcher: async (url, init) => {
        const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
        sentOnExpired.push({
          method: href.split('/').pop() ?? '',
          body: typeof init?.body === 'string' ? init.body : '',
        });
        return Response.json({ ok: true, result: true });
      },
      services: {
        auth: {
          inspect: async () => {
            throw new HttpError('Expired', 410);
          },
          decide: async () => {
            throw new HttpError('Expired', 410);
          },
        },
        account: () => {
          throw Error('Auth flow must not resolve account');
        },
      },
    });
    await expiredRuntime.handle({
      update_id: 105,
      message: {
        message_id: 7,
        date: 1_700_000_000,
        from: { id: allowedNumericId, is_bot: false, first_name: 'Allowed', language_code: 'en' },
        chat: { id: allowedNumericId, type: 'private', first_name: 'Allowed' },
        text: `/start auth_${challenge}`,
      },
    });
    assert.equal(sentOnExpired.length, 1);
    assert.equal(sentOnExpired[0]?.method, 'sendMessage');
    assert.match(sentOnExpired[0]?.body ?? '', /expired/i);
  });
});

test('Telegram auth requires both a username and a token', async () => {
  const { env, fetch, sqlite } = fixture();
  try {
    delete env.TELEGRAM_BOT_TOKEN;
    const options = await fetch('https://ritm.test/api/auth/options');
    const available: unknown = await options.json();
    assert.deepEqual(available, { email: true, telegram: false, whatsapp: false });
    const cookie = await issueBrowserSession(env, 'unconfigured-telegram');
    for (const path of ['/api/auth/request', '/api/account/telegram']) {
      const response = await fetch(`https://ritm.test${path}`, {
        method: 'POST',
        headers: {
          Origin: 'https://ritm.test',
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      assert.equal(response.status, 503);
    }
    env.TELEGRAM_BOT_TOKEN = 'test-token';
    const configured = await fetch('https://ritm.test/api/auth/options');
    const enabled: unknown = await configured.json();
    assert.deepEqual(enabled, { email: true, telegram: true, whatsapp: false });
    env.TELEGRAM_BOT_USERNAME = '';
    const missingUsername = await fetch('https://ritm.test/api/auth/options');
    const disabled: unknown = await missingUsername.json();
    assert.deepEqual(disabled, { email: true, telegram: false, whatsapp: false });
  } finally {
    sqlite.close();
  }
});

test('POST /api/auth/logout invalidates all sessions for the signed-in user without affecting other users or allowing pending logout hijack', async () => {
  const { env, fetch, sqlite } = fixture();
  try {
    const userASession1 = await issueBrowserSession(env, '99001');
    const userASession2 = await issueBrowserSession(env, '99001');
    const userBSession = await issueBrowserSession(env, '99002');

    const getEvents = (cookie: string) =>
      fetch('https://ritm.test/api/events', { headers: { Cookie: cookie } });
    const postLogout = (cookie: string) =>
      fetch('https://ritm.test/api/auth/logout', {
        method: 'POST',
        headers: {
          Origin: 'https://ritm.test',
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: '{}',
      });

    assert.equal((await getEvents(userASession1)).status, 200);
    assert.equal((await getEvents(userASession2)).status, 200);
    assert.equal((await getEvents(userBSession)).status, 200);

    // An unapproved pending Telegram login claimed by user A must NOT revoke user A's approved sessions.
    const pendingRes = await fetch('https://ritm.test/api/auth/request', {
      method: 'POST',
      headers: { Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(pendingRes.status, 201);
    const pendingCookie = pendingRes.headers.get('Set-Cookie')?.split(';')[0] ?? '';
    const pendingData = await expectReply(pendingRes, replies.login, 201);
    const pendingChallenge = new URL(pendingData.botUrl).searchParams.get('start')!.slice(5);
    await inspectTelegramAuth(env, pendingChallenge, '99001');

    assert.equal((await postLogout(pendingCookie)).status, 200);
    assert.equal((await getEvents(userASession1)).status, 200);
    assert.equal((await getEvents(userASession2)).status, 200);

    // An expired cookie for User A must NOT revoke User A's active sessions.
    const expiredCookie = await issueBrowserSession(env, '99001');
    const expiredSecret = expiredCookie.slice('ritm_browser='.length);
    const expiredTime = Date.now() - 60_000;
    sqlite
      .prepare('UPDATE browser_sessions SET expires_at=? WHERE cookie_hash=?')
      .run(expiredTime, await hash(expiredSecret));
    assert.equal((await postLogout(expiredCookie)).status, 200);
    assert.equal((await getEvents(userASession1)).status, 200);
    assert.equal((await getEvents(userASession2)).status, 200);

    // Logging out Session 1 revokes BOTH Session 1 and Session 2 for User A, while User B stays 200.
    const logoutRes = await postLogout(userASession1);
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('Set-Cookie') ?? '', /Max-Age=0/);
    assert.equal((await getEvents(userASession1)).status, 401);
    assert.equal((await getEvents(userASession2)).status, 401);
    assert.equal((await getEvents(userBSession)).status, 200);

    // UUID user with linked Telegram: logout revokes approved sessions + linked Telegram pending rows,
    // while leaving another user's sessions untouched.
    const uuidUserId = 'acct_logout_uuid_user';
    const uuidSession1 = await issueBrowserSession(env, uuidUserId, 'email');
    const uuidSession2 = await issueBrowserSession(env, uuidUserId, 'telegram');
    sqlite
      .prepare(
        "INSERT INTO linked_accounts(provider, provider_id, user_id) VALUES('telegram', ?, ?)",
      )
      .run('99003', uuidUserId);
    const linkedPendingRes = await fetch('https://ritm.test/api/auth/request', {
      method: 'POST',
      headers: { Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(linkedPendingRes.status, 201);
    const linkedPendingCookie = linkedPendingRes.headers.get('Set-Cookie')?.split(';')[0] ?? '';
    const linkedPendingData = await expectReply(linkedPendingRes, replies.login, 201);
    const linkedPendingChallenge = new URL(linkedPendingData.botUrl).searchParams
      .get('start')!
      .slice(5);
    await inspectTelegramAuth(env, linkedPendingChallenge, '99003');

    assert.equal((await postLogout(uuidSession1)).status, 200);
    assert.equal((await getEvents(uuidSession1)).status, 401);
    assert.equal((await getEvents(uuidSession2)).status, 401);
    const linkedPendingStatus = await expectReply(
      await fetch('https://ritm.test/api/auth/status', {
        headers: { Cookie: linkedPendingCookie },
      }),
      replies.status,
    );
    assert.equal(linkedPendingStatus.status, 'expired');
    assert.equal((await getEvents(userBSession)).status, 200);
  } finally {
    sqlite.close();
  }
});

test('agreement expires, cancellation is local, and stale browser approval cannot follow a new link', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, rawPost, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const begin = async (id: string) => {
    const reply = await rawPost('/api/auth/request', {});
    const cookie = reply.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const challenge = new URL((await expectReply(reply, replies.login, 201)).botUrl).searchParams
      .get('start')!
      .slice(5);
    await inspectTelegramAuth(env, challenge, id);
    await decideTelegramAuth(env, challenge, id, 'approve');
    const { agreementId } = await expectReply(
      await request('/api/auth/options', { cookie }),
      replies.options,
    );
    assert.ok(agreementId);
    return (cancel = false) =>
      rawPost(
        '/api/auth/telegram/agreement',
        cancel ? { agreementId, cancel: true } : { agreementId, termsAccepted: true },
        cookie,
      );
  };
  const cancel = await begin('1001');
  assert.equal((await cancel(true)).status, 200);
  assert.equal((await cancel()).status, 409);
  const expired = await begin('1002');
  sqlite.exec('UPDATE auth_requests SET pending_until=0');
  assert.equal((await expired()).status, 409);
  assert.equal(sqlite.prepare('SELECT * FROM users').get(), undefined);
  const stale = await begin('1003');
  const current = await loginWithTelegram('1003');
  assert.equal((await stale()).status, 409);
  assert.equal((await request('/api/profile', { cookie: current.sessionCookie })).status, 200);
  sqlite.prepare('UPDATE users SET terms_accepted=0 WHERE id=?').run(current.user.id);
  assert.equal((await request('/api/profile', { cookie: current.sessionCookie })).status, 401);
  const restore = await begin('1003');
  assert.equal((await restore()).status, 200);
});
