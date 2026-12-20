import { DiscordClient } from '../../src/server/integrations/discord/client.js';
import { expectReply, replies } from '../helpers/replies.js';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, test, vi } from 'vitest';
import { consumeScoring } from '../../src/server/http/scoring-queue.js';
import { discordInteraction } from '../../src/server/http/webhooks/discord.js';
import { discordConfig } from '../../src/server/core/messenger.js';
import { recognize } from '../helpers/voice.js';
import { discordSender } from '../../src/server/core/messenger.js';
import { DiscordGateway } from '../../src/server/discord-gateway.js';
import { sweepExpired } from '../../src/server/models/expiry.js';
import { timestamp } from '../../src/server/core/clock.js';
import { createHarness } from '../auth-harness.js';
import {
  acceptMessengerRegistration,
  messengerRegistration,
} from '../../src/server/models/users.js';
import { cookie } from '../support.js';
const app = '111111111111111111';
const user = '222222222222222222';
const channel = '333333333333333333';
const other = '444444444444444444';
const second = '555555555555555555';
const handles: { close(): void }[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const endpoint = 'https://ritm.test/webhook/discord';
function signed(body: unknown, at = timestamp()) {
  const data = JSON.stringify(body);
  const signature = sign(null, Buffer.from(`${at}${data}`), privateKey);
  return new Request(endpoint, {
    method: 'POST',
    body: data,
    headers: {
      'x-signature-ed25519': signature.toString('hex'),
      'x-signature-timestamp': String(at),
    },
  });
}
const click = (custom_id: string) => ({ type: 3, data: { component_type: 2, custom_id } });
function oauth(url: string, id = user) {
  const params = new URL(url).searchParams;
  assert.equal(params.get('redirect_uri'), 'https://ritm.test/api/auth/discord/callback');
  assert.equal(params.get('code_challenge_method'), 'S256');
  const provider = vi.fn(async (input: string, init: RequestInit) => {
    assert.equal(init.redirect, 'manual');
    if (input === 'https://discord.com/api/oauth2/token') {
      assert.ok(init.body instanceof URLSearchParams);
      assert.equal(init.body.get('code'), 'test-code');
      assert.equal(init.body.get('client_id'), app);
      const verifier = init.body.get('code_verifier');
      assert.ok(verifier);
      assert.equal(
        createHash('sha256').update(verifier).digest('base64url'),
        params.get('code_challenge'),
      );
      return Response.json({ token_type: 'Bearer', access_token: 'synthetic' });
    }
    assert.equal(input, 'https://discord.com/api/v10/users/@me');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic');
    return Response.json({ id });
  });
  vi.stubGlobal('fetch', provider);
  return { state: params.get('state'), code: 'test-code' };
}
const complete = '/api/auth/discord/complete';
const start = { type: 2, data: { name: 'start' } };
function setup() {
  const harness = createHarness();
  const { env, sqlite } = harness;
  handles.push(sqlite);
  const wake = vi.fn(async () => new Response('OK'));
  const queue: unknown[] = [];
  Object.assign(env, {
    DISCORD_APPLICATION_ID: app,
    DISCORD_PUBLIC_KEY: publicKey
      .export({ type: 'spki', format: 'der' })
      .subarray(-32)
      .toString('hex'),
    DISCORD_BOT_TOKEN: 'test',
    XAI_API_KEY: 'mock',
    DISCORD_GATEWAY: { idFromName: (id: string) => id, get: () => ({ fetch: wake }) },
    SCORING_QUEUE: { send: async (job: unknown) => queue.push(job) },
  });
  const sent: string[] = [];
  const provider: typeof fetch = async (url, init) => {
    assert.equal(init?.method, 'PATCH');
    assert.equal(new Headers(init.headers).has('Authorization'), false);
    assert.ok((url instanceof Request ? url.url : url.toString()).endsWith('/messages/@original'));
    assert.ok(typeof init.body === 'string');
    sent.push(init.body);
    return Response.json({});
  };
  let counter = 0;
  const submit = async (input: object, from = user) => {
    const body = {
      application_id: app,
      id: `12345678901234${1000 + counter++}`,
      token: 'test',
      channel: { type: 1, id: channel },
      context: 1,
      user: { id: from },
      ...input,
    };
    return discordInteraction(signed(body), env, undefined, provider);
  };
  return { ...harness, wake, queue, sent, submit };
}
test('only signed, fresh Discord DM interactions reach the bot', async () => {
  const q = setup();
  const ping = { application_id: app, type: 1 };
  assert.deepEqual(await (await discordInteraction(signed(ping), q.env)).json(), { type: 1 });
  assert.equal((await discordInteraction(signed(ping, timestamp() - 301), q.env)).status, 401);
  const tampered = signed(ping);
  tampered.headers.set('x-signature-ed25519', '00'.repeat(64));
  assert.equal((await discordInteraction(tampered, q.env)).status, 401);
  assert.equal((await q.submit({ ...start, application_id: other })).status, 401);
  for (const invalid of [
    { guild_id: other },
    { context: 0 },
    { channel: { type: 3, id: channel } },
    { user: { id: user, bot: true } },
  ]) {
    assert.match(await (await q.submit({ ...start, ...invalid })).text(), /"type":4/);
  }
  assert.equal(q.sent.length, 0);
  assert.equal(q.wake.mock.calls.length, 0);
});
test('Discord sign-in and reauthentication are bound to the approver and need no Gateway', async () => {
  const q = setup();
  const r = await q.rawPost('/api/auth/discord/request', {});
  let sessionCookie = cookie(r);
  const { botUrl, challenge } = await expectReply(r, replies.login, 201);
  assert.equal(challenge, undefined);
  const grant = oauth(botUrl);
  const status = () =>
    q
      .request('/api/auth/status', { cookie: sessionCookie })
      .then((response) => expectReply(response, replies.status));
  assert.equal((await q.rawPost(complete, grant)).status, 410);
  assert.equal(
    (await q.rawPost(complete, { ...grant, state: 'a'.repeat(43) }, sessionCookie)).status,
    410,
  );
  assert.equal((await status()).status, 'pending');
  assert.equal((await q.rawPost(complete, grant, sessionCookie)).status, 200);
  assert.equal((await q.rawPost(complete, grant, sessionCookie)).status, 410);
  assert.equal((await status()).status, 'agreement');
  const { agreementId } = await expectReply(
    await q.request('/api/auth/options', { cookie: sessionCookie }),
    replies.options,
  );
  assert.ok(agreementId);
  const accepted = await q.rawPost(
    '/api/auth/telegram/agreement',
    { agreementId, termsAccepted: true },
    sessionCookie,
  );
  assert.equal(accepted.status, 200);
  sessionCookie = cookie(accepted);
  const profile = await expectReply(
    await q.request('/api/profile', { cookie: sessionCookie }),
    replies.profile,
  );
  assert.equal(profile.discord?.linked, true);
  assert.equal(profile.discord?.botId, app);
  assert.equal(profile.telegram, null);
  assert.equal(profile.whatsapp.linked, false);
  const proof = await expectReply(
    await q.rawPost('/api/account/reauth', {}, sessionCookie),
    replies.link,
    202,
  );
  assert.notEqual(proof.botUrl, botUrl);
  assert.equal((await q.rawPost(complete, oauth(proof.botUrl), sessionCookie)).status, 200);
  const renewed = await expectReply(
    await q.request(`/api/account/reauth/status?challenge=${proof.challenge}`, {
      cookie: sessionCookie,
    }),
    replies.status,
  );
  assert.equal(renewed.status, 'approved');
  assert.equal(q.wake.mock.calls.length, 0);
  assert.equal(q.queue.length, 0);
});
test('Discord link, status and unlink proofs are channel specific', async () => {
  const q = setup();
  const { sessionCookie } = await q.registerEmailAccount(
    'discord@example.test',
    'test-password-for-linking',
  );
  await q.linkTelegramToAccount(sessionCookie, '44444');
  const path = '/api/account/discord';
  const { challenge, botUrl } = await expectReply(
    await q.request(path, { method: 'POST', cookie: sessionCookie, data: {} }),
    replies.link,
  );
  const different = await q.registerEmailAccount(
    'another@example.test',
    'test-password-for-linking',
  );
  const grant = oauth(botUrl);
  assert.equal((await q.rawPost(complete, grant, different.sessionCookie)).status, 410);
  assert.equal((await q.rawPost(complete, grant, sessionCookie)).status, 200);
  for (const messenger of ['discord', 'telegram']) {
    const status = await expectReply(
      await q.request(`/api/account/${messenger}/status?challenge=${challenge}`, {
        cookie: sessionCookie,
      }),
      replies.status,
    );
    assert.equal(status.status, messenger === 'discord' ? 'approved' : 'expired');
  }
  const unlink = { method: 'DELETE', cookie: sessionCookie };
  const proof = await expectReply(await q.request(path, unlink), replies.link, 202);
  assert.equal((await q.rawPost(complete, oauth(proof.botUrl), sessionCookie)).status, 200);
  const approved = { ...unlink, headers: { 'Daymerit-Approval': proof.challenge } };
  assert.equal((await q.request('/api/account/telegram', approved)).status, 410);
  const profile = await expectReply(await q.request(path, approved), replies.profile);
  assert.equal(profile.discord?.linked, false);
  assert.equal(profile.telegram?.id, '44444');
  assert.equal(q.wake.mock.calls.length, 0);
});
test('Discord alone can replace email and keep the calendar accessible', async () => {
  const q = setup();
  const { sessionCookie: cookie } = await q.registerEmailAccount(
    'discord-only@example.test',
    'test-password-for-discord',
  );
  const link = await expectReply(
    await q.request('/api/account/discord', { method: 'POST', cookie, data: {} }),
    replies.link,
  );
  assert.equal((await q.rawPost(complete, oauth(link.botUrl), cookie)).status, 200);
  q.resetRateLimits();
  const unlink = { method: 'DELETE', cookie };
  const result = await q.approvedEmailRequest('/api/account/email', unlink);
  const profile = await expectReply(result, replies.profile);
  assert.equal(profile.email, null);
  assert.equal(profile.discord?.linked, true);
  assert.equal((await q.request('/api/profile', { cookie })).status, 200);
  assert.equal((await q.request('/api/account/discord', unlink)).status, 400);
});
test('Discord refusal ends the pending sign-in and returns the app error code', async () => {
  const q = setup();
  const request = await q.rawPost('/api/auth/discord/request', {});
  const { botUrl } = await expectReply(request, replies.login, 201);
  const grant = oauth(botUrl);
  const current = cookie(request);
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ error: 'invalid_grant' }, { status: 400 }),
  );
  const result = await q.rawPost(complete, grant, current);
  const failure = await expectReply(result, replies.error, 401);
  assert.equal(failure.code, 'DISCORD_AUTH_FAILED');
  const status = await q.request('/api/auth/status', { cookie: current });
  assert.equal((await expectReply(status, replies.status)).status, 'denied');
  assert.equal(vi.mocked(fetch).mock.calls.length, 1);
});
test('Discord cancellation stops the pending login without exchanging a code', async () => {
  const q = setup();
  const request = await q.rawPost('/api/auth/discord/request', {});
  const { botUrl } = await expectReply(request, replies.login, 201);
  const grant = oauth(botUrl);
  const current = cookie(request);
  assert.equal((await q.rawPost(complete, { ...grant, code: null }, current)).status, 200);
  assert.equal(
    (await expectReply(await q.request('/api/auth/status', { cookie: current }), replies.status))
      .status,
    'denied',
  );
  assert.equal((await q.rawPost(complete, grant, current)).status, 410);
  assert.equal(vi.mocked(fetch).mock.calls.length, 0);
});
test('only a signed start after accepting the terms or a resume button wakes the Gateway', async () => {
  const q = setup();
  await q.submit(start);
  assert.ok(q.sent.at(-1)?.includes('"custom_id":"agree"'));
  assert.equal(q.wake.mock.calls.length, 0);
  await q.submit(click('agree'));
  assert.equal(q.wake.mock.calls.length, 1);
  await q.submit(click('resume'));
  assert.equal(q.wake.mock.calls.length, 2);
  assert.equal(q.queue.length, 0);
});

class Socket extends EventTarget {
  readyState = 1;
  frames: string[] = [];
  constructor(readonly url: string) {
    super();
    sockets.push(this);
  }
  send(data: string) {
    this.frames.push(data);
  }
  close(code: number) {
    this.readyState = 3;
    this.closed = code;
  }
  closed = 0;
  emit(packet: object) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(packet) }));
  }
}
const sockets: Socket[] = [];
async function gateway(previousOwner?: string) {
  const q = setup();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  sockets.length = 0;
  vi.stubGlobal('WebSocket', Socket);
  const sent: string[] = [];
  const provider: typeof fetch = async (url, init) => {
    if ((url instanceof Request ? url.url : url.toString()).includes('api.x.ai/')) {
      return Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify({ hasTask: true }) }],
          },
        ],
      });
    }
    assert.ok(
      (url instanceof Request ? url.url : url.toString()).includes('discord.com/api/v10/channels/'),
    );
    if (typeof init?.body === 'string') {
      sent.push(init.body);
    }
    return Response.json({});
  };
  vi.stubGlobal('fetch', provider);
  const storage = {
    list: vi.fn().mockResolvedValue(new Map()),
    put: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
  };
  const pending: Promise<unknown>[] = [];
  const state = {
    storage,
    waitUntil: (p: Promise<unknown>) => {
      pending.push(p);
    },
    blockConcurrencyWhile: <T>(f: () => Promise<T>) => {
      const p = f();
      pending.push(p);
      return p;
    },
  };
  const gateway = new DiscordGateway(state, q.env);
  const flush = async () => {
    while (pending.length) {
      await Promise.all(pending.splice(0));
    }
  };
  await flush();
  async function open(id: string, address: string) {
    const senderId = await discordSender(app, id);
    await acceptMessengerRegistration(q.env, senderId, 'en');
    const account = (await messengerRegistration(q.env, senderId))?.id;
    assert.ok(account);
    if (previousOwner) {
      q.sqlite.prepare('UPDATE users SET replay_scope=? WHERE id=?').run('412', account);
    }
    return gateway.fetch(
      new Request('https://gateway/start', {
        method: 'POST',
        body: JSON.stringify({
          senderId,
          channel: address,
          language: 'en',
          account: previousOwner ?? account,
        }),
      }),
    );
  }
  const first = open(user, channel);
  await vi.waitFor(() => assert.ok(sockets.length));
  const socket = sockets[0];
  assert.ok(socket);
  socket.emit({ op: 10, d: { heartbeat_interval: 40000 } });
  assert.ok(socket.frames[0]?.includes('"intents":4096'));
  socket.emit({
    op: 0,
    t: 'READY',
    s: 1,
    d: { session_id: 'session', resume_gateway_url: 'wss://gateway.discord.gg', user: { id: app } },
  });
  assert.equal((await first).status, 200);
  await flush();
  let seq = 1;
  const send = async (overrides: object = {}) => {
    socket.emit({
      op: 0,
      t: 'MESSAGE_CREATE',
      s: ++seq,
      d: {
        channel_id: channel,
        author: { id: user },
        timestamp: new Date().toISOString(),
        id: `67891234567890${1000 + seq}`,
        content: 'I read a book',
        ...overrides,
      },
    });
    await flush();
  };
  return { ...q, open, socket, send, flush, sent, storage, provider, gateway };
}
test.each(['412', '413'])(
  'Gateway sessions crossing account conversion require an exact old owner (%s)',
  async (previousOwner) => {
    const q = await gateway(previousOwner);
    await q.send();
    assert.equal(q.queue.length, previousOwner === '412' ? 1 : 0);
  },
);
test('DM sessions share one connection but expire independently and stay paused until resumed', async () => {
  const q = await gateway();
  await q.open(other, second);
  assert.equal(sockets.length, 1);
  for (const input of [
    { guild_id: second },
    { author: { id: other } },
    { author: { id: user, bot: true } },
    { channel_id: second },
    { timestamp: new Date(Date.now() - 10000).toISOString() },
    { content: '/auth secret' },
    { content: `dm_auth_${'a'.repeat(43)}` },
  ]) {
    await q.send(input);
  }
  assert.equal(q.queue.length, 0);
  vi.setSystemTime(Date.now() + 10 * 60000);
  const id = '666666666666666666';
  await q.send({ id, content: 'today-i-finished-reading-a-really-good-book' });
  assert.equal(q.queue.length, 1);
  assert.ok(await consumeScoring(q.env, q.queue[0], q.provider));
  assert.ok(q.sent.at(-1)?.includes('Daymerit'));
  assert.ok(q.sent.at(-1)?.includes('"flags":4'));
  assert.ok(q.sent.at(-1)?.includes('"allowed_mentions":{"parse":[]}'));
  await q.send({ id });
  assert.equal(q.queue.length, 1);
  vi.setSystemTime(Date.now() + 6 * 60000);
  await q.gateway.alarm();
  assert.equal(q.socket.closed, 0);
  assert.ok(q.sent.at(-1)?.includes('"custom_id":"resume"'));
  await q.send({ channel_id: second, author: { id: other } });
  assert.equal(q.queue.length, 1);
  await q.send({
    content: '',
    attachments: [
      {
        url: 'https://cdn.discordapp.com/attachments/123/456/voice.ogg',
        duration_secs: 3,
        size: 1024,
        content_type: 'audio/ogg',
      },
    ],
  });
  assert.equal(q.queue.length, 2);
  vi.setSystemTime(Date.now() + 15 * 60000);
  await q.gateway.alarm();
  assert.equal(q.socket.closed, 1000);
  assert.equal(q.storage.deleteAlarm.mock.calls.length, 1);
});
test('a disconnect during a failed Discord handoff replays from the admitted sequence', async () => {
  const q = await gateway();
  assert.ok(q.env.SCORING_QUEUE);
  vi.spyOn(q.env.SCORING_QUEUE, 'send').mockImplementationOnce(async () => {
    q.socket.emit({ op: 7, d: null });
    throw new Error('Queue unavailable');
  });
  await q.send();
  await q.flush();
  await q.gateway.alarm();
  const next = sockets[1];
  assert.ok(next);
  next.emit({ op: 10, d: { heartbeat_interval: 40000 } });
  assert.ok(next.frames[0]?.includes('"op":6'));
  assert.ok(next.frames[0]?.includes('"seq":1'));
});
test('expiring the last chat keeps a reconnect alive for a pending Discord start', async () => {
  const q = await gateway();
  vi.setSystemTime(Date.now() + 15 * 60000 - 1000);
  q.socket.emit({ op: 7, d: null });
  await q.flush();
  await q.gateway.alarm();
  const next = sockets[1];
  assert.ok(next);
  next.emit({ op: 10, d: { heartbeat_interval: 40000 } });
  const start = vi.spyOn(q.gateway, 'fetch');
  const joining = q.open(other, second);
  await vi.waitFor(() => assert.equal(start.mock.calls.length, 1));
  vi.setSystemTime(Date.now() + 1001);
  await q.gateway.alarm();
  next.emit({ op: 0, t: 'RESUMED', s: 2, d: {} });
  const response = await joining;
  assert.equal(response.status, 200);
  await q.flush();
  vi.setSystemTime(Date.now() + 16 * 60000);
  await q.gateway.alarm();
  assert.equal(next.closed, 1000);
});
test('a failed Discord start during reconnect does not enroll the new chat', async () => {
  const q = await gateway();
  await vi.advanceTimersByTimeAsync(80001);
  await q.flush();
  const response = await q.open(other, second);
  assert.equal(response.status, 503);
  vi.setSystemTime(Date.now() + 16 * 60000);
  await q.gateway.alarm();
  assert.equal(q.sent.length, 1);
  assert.ok(!q.storage.put.mock.calls.some(([key]) => key === `dm:${second}`));
});
test('a missed heartbeat resumes the application session without starting a second identify', async () => {
  const q = await gateway();
  await vi.advanceTimersByTimeAsync(80001);
  await q.flush();
  assert.equal(q.socket.closed, 4000);
  await q.gateway.alarm();
  const next = sockets[1];
  assert.ok(next);
  next.emit({ op: 10, d: { heartbeat_interval: 40000 } });
  assert.ok(next.frames[0]?.includes('"op":6'));
  assert.ok(next.frames[0]?.includes('"seq":1'));
  next.emit({ op: 0, t: 'RESUMED', s: 2, d: {} });
  await q.flush();
  vi.setSystemTime(Date.now() + 16 * 60000);
  await q.gateway.alarm();
  assert.equal(next.closed, 1000);
});
test('Discord voice notes confine the signed attachment and respect a separate spoken language', async () => {
  const q = setup();
  const config = discordConfig(q.env);
  assert.ok(config);
  const source = 'https://cdn.discordapp.com/attachments/123/456/voice-message.ogg?ex=mock';
  const review = {
    language: 'en',
    voiceLanguage: 'ru',
    renew: async () => {},
    onResponse: async () => {},
    select: async () => 'preferred' as const,
  };
  let calls = 0;
  const provider: typeof fetch = async (url, init) => {
    calls++;
    const path = url instanceof Request ? url.url : url.toString();
    assert.equal(init?.redirect, 'manual');
    if (path === source) {
      assert.equal(new Headers(init.headers).get('authorization'), null);
      return new Response('mock');
    }
    assert.equal(path, 'https://api.x.ai/v1/stt');
    assert.ok(init.body instanceof FormData);
    assert.equal(init.body.get('language'), calls === 2 ? null : 'ru');
    return Response.json({ text: 'Прочитал книгу', language: 'ru', duration: 3 });
  };
  const client = new DiscordClient(config, channel, provider, review.renew);
  assert.equal(
    await recognize(
      client,
      source.replace('discordapp.com', 'discordapp.com.example'),
      provider,
      review,
    ),
    null,
  );
  assert.equal(calls, 0);
  assert.equal(await recognize(client, source, provider, review), 'Прочитал книгу');
  assert.equal(calls, 3);
});
test('unlink during Discord admission leaves no unprunable delivery or message digest', async () => {
  const q = await gateway();
  q.sqlite.exec(`
    CREATE TRIGGER disconnect_during_admission AFTER INSERT ON messenger_deliveries BEGIN
      DELETE FROM linked_accounts WHERE provider='discord';
    END;
  `);
  await q.send();
  assert.deepEqual(q.queue, []);
  assert.deepEqual(q.sent, []);
  await sweepExpired(q.env, Date.now() + 31 * 86_400_000);
  assert.equal(q.sqlite.prepare('SELECT 1 FROM messenger_deliveries').get(), undefined);
});

test('unlink cancels queued Discord messages and stops stale DMs from keeping the connection awake', async () => {
  const q = await gateway();
  await q.send();
  assert.equal(q.queue.length, 1);
  q.sqlite.prepare("DELETE FROM linked_accounts WHERE provider='discord'").run();
  await q.send();
  assert.equal(q.queue.length, 1);
  assert.equal(q.socket.closed, 1000);
  assert.ok(await consumeScoring(q.env, q.queue[0], q.provider));
  assert.deepEqual(q.sent, []);
});

test('Discord preview gates OAuth and bot commands by the configured user', async () => {
  const q = setup();
  const request = await q.rawPost('/api/auth/discord/request', {});
  const { botUrl } = await expectReply(request, replies.login, 201);
  Object.assign(q.env, {
    DEPLOY_ENV: 'preview',
    PREVIEW_GENERATION: 'preview1',
    TELEGRAM_ADMIN_USER_ID: '101',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: 'example.test',
  });
  assert.equal(discordConfig(q.env), null);
  q.env.DISCORD_ADMIN_USER_ID = user;
  assert.match(await (await q.submit(start, other)).text(), /"type":4/);
  assert.equal(q.sent.length, 0);
  await q.submit(start);
  assert.equal(q.sent.length, 1);
  q.sqlite
    .prepare("INSERT OR REPLACE INTO preview_release(id,generation) VALUES(1,'preview1')")
    .run();
  assert.equal((await q.rawPost(complete, oauth(botUrl, other), cookie(request))).status, 403);
});

test('Discord explains speech service refusals without starting scoring', async () => {
  const q = await gateway();
  const url = 'https://cdn.discordapp.com/attachments/123/456/voice.ogg';
  await q.send({
    content: '',
    attachments: [{ url, duration_secs: 3, size: 1024, content_type: 'audio/ogg' }],
  });
  const settled = await consumeScoring(q.env, q.queue[0], async (input, init) => {
    if (input instanceof URL && input.href === url) {
      return new Response('synthetic');
    }
    if (input === 'https://api.x.ai/v1/stt') {
      return new Response(null, { status: 403 });
    }
    assert.notEqual(input, 'https://api.x.ai/v1/responses');
    return q.provider(input, init);
  });
  assert.equal(settled, true);
  assert.match(q.sent.at(-1) ?? '', /transcription is unavailable/);
});

test('Discord explains rejected audio without sending it for scoring', async () => {
  const q = await gateway();
  await q.send({
    content: '',
    attachments: [
      {
        url: 'https://cdn.discordapp.com/attachments/123/456/voice.ogg',
        duration_secs: 181,
        size: 1024,
        content_type: 'audio/ogg',
      },
    ],
  });
  assert.equal(q.queue.length, 0);
  assert.ok(q.sent.at(-1)?.includes('transcribe'));
});
test('Discord work can settle if the integration is disabled after enqueue', async () => {
  const q = await gateway();
  await q.send();
  delete q.env.DISCORD_BOT_TOKEN;
  assert.equal(await consumeScoring(q.env, q.queue[0], q.provider), true);
});

test('Discord link conflicts reach the initiating account without exposing another calendar', async () => {
  const q = setup();
  const path = '/api/account/discord';
  const first = await q.registerEmailAccount(
    'first-link@example.test',
    'test-password-for-linking',
  );
  const secondAccount = await q.registerEmailAccount(
    'second-link@example.test',
    'test-password-for-linking',
  );
  for (const { sessionCookie: browser } of [first, secondAccount]) {
    const { botUrl, challenge } = await expectReply(
      await q.request(path, { method: 'POST', cookie: browser, data: {} }),
      replies.link,
    );
    const result = await q.rawPost(complete, oauth(botUrl), browser);
    if (browser === first.sessionCookie) {
      assert.equal(result.status, 200);
      continue;
    }
    assert.equal((await expectReply(result, replies.status)).status, 'pending');
    const poll = await q.request(`${path}/status?challenge=${challenge}`, { cookie: browser });
    assert.deepEqual(await expectReply(poll, replies.status), {
      status: 'pending',
      reviewInChat: true,
    });
    await q.submit({ type: 2, data: { name: 'merge' } });
    assert.match(q.sent.at(-1) ?? '', /\/unlink/);
    assert.doesNotMatch(q.sent.at(-1) ?? '', /dm:merge:/);
    const unrelated = await q.request(`${path}/status?challenge=${challenge}`, {
      cookie: first.sessionCookie,
    });
    assert.equal((await expectReply(unrelated, replies.status)).status, 'expired');
  }
});

test('a rejected Discord notice cannot interrupt other conversations or repeat immediately', async () => {
  for (const status of [403, 429]) {
    const q = await gateway();
    await q.open(other, second);
    const reject = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', reject);
    await q.send({ content: '/auth x' });
    await q.send({ content: '/auth x' });
    assert.equal(reject.mock.calls.length, 1);
    await q.send({ channel_id: second, author: { id: other } });
    assert.equal(q.queue.length, 1);
    assert.equal(q.socket.closed, 0);
  }
});
test('Discord never sends a pause notice after unlink', async () => {
  const q = await gateway();
  q.sqlite.prepare("DELETE FROM linked_accounts WHERE provider='discord'").run();
  vi.setSystemTime(Date.now() + 16 * 60000);
  await q.gateway.alarm();
  assert.equal(q.sent.length, 0);
});

test('a failed ownership check skips only that Discord pause notice', async () => {
  const q = await gateway();
  await q.open(other, second);
  vi.setSystemTime(Date.now() + 16 * 60000);
  vi.spyOn(q.env.DB, 'prepare').mockImplementationOnce(() => {
    throw new Error('D1 unavailable');
  });
  await q.gateway.alarm();
  assert.equal(q.sent.length, 1);
  assert.ok(q.sent[0]?.includes('resume'));
});

test('Discord resolves an empty account after OAuth in signed DMs without waking the Gateway', async () => {
  const q = setup();
  const sender = await discordSender(app, user);
  await acceptMessengerRegistration(q.env, sender, 'en');
  const { sessionCookie, user: web } = await q.registerEmailAccount(
    'discord-web@example.test',
    'secure-test-password-345',
  );
  q.sqlite
    .prepare(
      "INSERT INTO events(user_id,id,date,time,title,points) VALUES(?,'web','2026-12-01','13:00','Walk',3)",
    )
    .run(web.id);
  const path = '/api/account/discord';
  const { challenge, botUrl } = await expectReply(
    await q.request(path, { method: 'POST', data: {}, cookie: sessionCookie }),
    replies.link,
  );
  const result = await q.rawPost(complete, oauth(botUrl), sessionCookie);
  assert.equal((await expectReply(result, replies.status)).status, 'pending');
  const status = async () =>
    expectReply(
      await q.request(`${path}/status?challenge=${challenge}`, { cookie: sessionCookie }),
      replies.status,
    );
  assert.deepEqual(await status(), { status: 'pending', reviewInChat: true });
  const first = () => {
    const id = q.sent.at(-1)?.match(/"custom_id":"(dm:[^"]+)"/)?.[1];
    assert.ok(id, q.sent.at(-1));
    return id;
  };
  await q.submit({ type: 2, data: { name: 'merge' } });
  assert.match(q.sent.at(-1) ?? '', /"style":2,"label":"Cancel","custom_id":"dm:dismiss:/);
  await q.submit(click(first()));
  assert.equal((await status()).status, 'approved');
  assert.equal((await messengerRegistration(q.env, sender))?.id, web.id);
  await q.submit({ type: 2, data: { name: 'unlink' } });
  await q.submit(click(first()));
  assert.equal(await messengerRegistration(q.env, sender), undefined);
  assert.equal(q.wake.mock.calls.length, 0);
  assert.equal(q.queue.length, 0);
});

test('Discord escapes literal punctuation while keeping entity offsets', () => {
  const client = new DiscordClient(
    { token: 'test', appId: 'test' },
    'channel',
    async () => assert.fail(),
    async () => {},
  );
  assert.equal(
    client.format('[x] 🌲 tree *', [{ type: 'bold', offset: 7, length: 4 }]),
    '\\[x\\] 🌲 **tree** \\*',
  );
});
