import assert from 'node:assert/strict';
import { handleTelegramUpdate } from '../src/server/bot/telegram-auth.js';
import { fixture, type RequestOptions } from './support.js';

const { env, fetch, sqlite } = fixture();
const userId = env.TELEGRAM_ALLOWED_USER_IDS.split(/[\s,]+/).find(Boolean) || '123';
const base = 'http://127.0.0.1:8766';
const apiHeaders = { Authorization: 'Bearer ' + env.APP_TOKEN, 'Content-Type': 'application/json' };
async function call(
  path: string,
  { method = 'GET', data, cookie, internal = false }: RequestOptions = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Origin: base,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(internal ? apiHeaders : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get('set-cookie')?.split(';')[0],
  };
}
const first = await call('/api/auth/request', {
  method: 'POST',
  data: { screen: '390 × 844', timezone: 'Europe/Lisbon' },
});
assert.equal(first.status, 201);
assert.equal(first.data.status, 'pending');
assert.ok(first.data.botUrl.startsWith('https://t.me/TestBot?start=auth_'));
assert.equal((await call('/api/events', { cookie: first.cookie })).status, 401);
const resume = await call('/api/auth/request', { method: 'POST', data: {}, cookie: first.cookie });
assert.equal(resume.data.botUrl, first.data.botUrl);
const challenge = new URL(first.data.botUrl).searchParams.get('start')!.slice(5);
const botPath = '/api/auth/bot/' + challenge;
assert.equal(
  (await call(botPath + '/inspect', { method: 'POST', data: { userId }, cookie: first.cookie }))
    .status,
  403,
);
assert.equal(
  (
    await call(botPath + '/inspect', {
      method: 'POST',
      data: { userId: 'not-allowed' },
      internal: true,
    })
  ).status,
  403,
);
assert.equal(
  (
    await call(botPath + '/decide', {
      method: 'POST',
      data: { userId, decision: 'approve' },
      internal: true,
    })
  ).status,
  409,
);
const inspect = await call(botPath + '/inspect', {
  method: 'POST',
  data: { userId },
  internal: true,
});
assert.equal(inspect.status, 200);
assert.equal(
  (
    await call(botPath + '/decide', {
      method: 'POST',
      data: { userId: '456', decision: 'approve' },
      internal: true,
    })
  ).status,
  409,
  'A different Telegram identity cannot approve the inspected request',
);
assert.equal(inspect.data.metadata.screen, '390 × 844');
const second = await call('/api/auth/request', { method: 'POST', data: {} });
try {
  assert.notEqual(first.cookie, second.cookie);
  const approved = await call(botPath + '/decide', {
    method: 'POST',
    data: { userId, decision: 'approve' },
    internal: true,
  });
  assert.equal(approved.data.status, 'approved');
  assert.equal(
    (
      await call(botPath + '/decide', {
        method: 'POST',
        data: { userId, decision: 'approve' },
        internal: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call(botPath + '/decide', {
        method: 'POST',
        data: { userId, decision: 'deny' },
        internal: true,
      })
    ).status,
    409,
  );
  assert.equal((await call('/api/auth/status', { cookie: first.cookie })).data.status, 'approved');
  assert.equal((await call('/api/events', { cookie: first.cookie })).status, 200);
  assert.equal((await call('/api/events', { cookie: second.cookie })).status, 401);
  assert.equal(
    (await call('/api/session', { method: 'POST', data: { token: env.APP_TOKEN } })).status,
    401,
  );
  const secondChallenge = new URL(second.data.botUrl).searchParams.get('start')!.slice(5);
  await call('/api/auth/bot/' + secondChallenge + '/inspect', {
    method: 'POST',
    data: { userId },
    internal: true,
  });
  await call('/api/auth/bot/' + secondChallenge + '/decide', {
    method: 'POST',
    data: { userId, decision: 'deny' },
    internal: true,
  });
  assert.equal((await call('/api/auth/status', { cookie: second.cookie })).data.status, 'denied');

  const sent: { method: string; data: Record<string, unknown> }[] = [];
  const telegram = async (method: string, data: Record<string, unknown> = {}) =>
    sent.push({ method, data });
  const backend = async () => ({
    status: 'pending',
    createdAt: Date.now(),
    metadata: { host: 'localhost', screen: '390 × 844' },
  });
  for (const update of [
    {
      message: {
        from: { id: -999 },
        chat: { id: -999, type: 'private' },
        text: '/start auth_' + challenge,
      },
    },
    {
      callback_query: {
        from: { id: -999 },
        message: { chat: { id: -999, type: 'private' } },
        data: 'auth:approve:' + challenge,
      },
    },
  ])
    await handleTelegramUpdate(
      {
        ...update,
        update_id: 99,
        callback_query: update.callback_query
          ? { ...update.callback_query, id: 'test' }
          : undefined,
      },
      {
        telegram,
        backend: () => {
          throw Error('Unauthorized backend call');
        },
        allowedIds: [userId],
      },
    );
  assert.equal(sent.length, 0);
  await handleTelegramUpdate(
    {
      update_id: 100,
      message: {
        from: { id: Number(userId) },
        chat: { id: Number(userId), type: 'private' },
        text: '/start auth_' + challenge,
      },
    },
    { telegram, backend, allowedIds: [userId] },
  );
  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.data.reply_markup);
} finally {
  for (const cookie of [first.cookie, second.cookie])
    await call('/api/auth/logout', { method: 'POST', data: {}, cookie });
}
assert.equal((await call('/api/events', { cookie: first.cookie })).status, 401);
console.log(
  'Auth checks passed: cookie binding, pending resume, valid Telegram identities, private-chat validation, approval, rejection, replay, logout, email login available.',
);

sqlite.close();
