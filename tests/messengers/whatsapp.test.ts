import { createApprovedSession } from '../../src/server/models/sessions.js';
import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test, afterEach, vi } from 'vitest';
import { z } from 'zod';
import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';
import {
  looksLikeWhatsAppAuth,
  validWhatsAppUrl,
  whatsappAuthUrl,
  whatsappChallenge,
  whatsappGreetingLanguage,
} from '../../src/shared/whatsapp-auth.js';
import { createHarness, interceptNextBatch } from '../auth-harness.js';
import { cookie, returningTelegramUser } from '../support.js';
import { timestamp } from '../../src/server/core/clock.js';
import { botText, scopeReply } from '../../src/server/i18n/bot.js';
import { botLinkState } from '../../src/server/models/bot-links.js';
import { whatsappConfig, whatsappSender } from '../../src/server/core/messenger.js';
import { whatsappWebhook } from '../../src/server/http/webhooks/whatsapp.js';
import { consumeScoring } from '../../src/server/http/scoring-queue.js';
import { startTelegramLink } from '../../src/server/http/auth/linking.js';
import { createLoginRequest } from '../../src/server/http/auth/telegram.js';
import { inspectTelegramAuth } from '../../src/server/use-cases/auth/telegram-approval.js';
import { profileForUser, updateUserPreferences } from '../../src/server/models/users.js';
import { recognize, recognizeTelegram } from '../helpers/voice.js';
import { WhatsAppClient } from '../../src/server/integrations/whatsapp/client.js';

const handles: { close(): void }[] = [];
afterEach(() => {
  for (const h of handles.splice(0)) {
    h.close();
  }
});
const endpoint = 'https://ritm.test/webhook/whatsapp';
const secret = 'synthetic';
const verify = 'v'.repeat(48);
const phone = '15550102030';
const button = z.object({
  interactive: z.object({
    action: z.object({ buttons: z.array(z.object({ reply: z.object({ id: z.string() }) })) }),
  }),
});
const text = (body: string) => ({ type: 'text', text: { body } });
const press = (id: string) => ({
  type: 'interactive',
  interactive: { type: 'button_reply', button_reply: { id } },
});
function setup(typingResponse?: () => Response) {
  const harness = createHarness();
  const { env, sqlite } = harness;
  handles.push(sqlite);
  Object.assign(env, {
    WHATSAPP_ACCESS_TOKEN: 'mock',
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: verify,
    WHATSAPP_PHONE_NUMBER_ID: '123',
    WHATSAPP_PHONE_NUMBER: phone,
    WHATSAPP_BUSINESS_ACCOUNT_ID: '444',
    XAI_API_KEY: 'mock',
  });
  const sent: string[] = [];
  const typing: unknown[] = [];
  const queue: unknown[] = [];
  const ai: string[] = [];
  env.SCORING_QUEUE = {
    async send(job) {
      queue.push(job);
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  const provider: typeof fetch = async function (this: unknown, url, init) {
    assert.equal(this, undefined, 'Workers fetch must not be invoked as a method');
    const path = url instanceof Request ? url.url : url.toString();
    if (path.endsWith('/555?phone_number_id=123')) {
      return Response.json({
        id: '555',
        file_size: 4,
        mime_type: 'audio/ogg',
        url: 'https://lookaside.fbsbx.com/whatsapp_business/test',
      });
    }
    if (path === 'https://lookaside.fbsbx.com/whatsapp_business/test') {
      return new Response('mock');
    }
    if (path === 'https://api.x.ai/v1/stt') {
      assert.equal(init?.redirect, 'manual');
      assert.ok(init?.body instanceof FormData);
      const language = init.body.get('language');
      assert.ok(language === null || language === 'ru');
      return Response.json({ text: 'Расскажи анекдот', language: 'ru', duration: 2 });
    }
    assert.ok(typeof init?.body === 'string');
    const body = init.body;
    if (path.startsWith('https://api.x.ai/')) {
      ai.push(body);
      const result = body.includes('transcript_choice')
        ? { choice: 'preferred' }
        : body.includes('introduction_opening')
          ? { hasTask: true }
          : body.includes('introduction_intent')
            ? { intent: 'confirm' }
            : { inScope: false, language: 'Russian', threadId: null };
      return Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify(result) }],
          },
        ],
      });
    }
    assert.equal(path, 'https://graph.facebook.com/v27.0/123/messages');
    assert.equal(init?.redirect, 'manual');
    const payload: unknown = JSON.parse(body);
    if (payload && typeof payload === 'object' && 'status' in payload) {
      typing.push(payload);
      return typingResponse?.() ?? Response.json({ success: true });
    }
    sent.push(body);
    return Response.json({ messages: [{ id: 'm' }] });
  };
  const deliver = (value: object, key = secret, business = '444', phoneId = '123') => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: business,
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: phoneId },
                ...value,
              },
            },
          ],
        },
      ],
    });
    const signature = createHmac('sha256', key).update(body).digest('hex');
    return whatsappWebhook(
      new Request(endpoint, {
        method: 'POST',
        headers: { 'x-hub-signature-256': `sha256=${signature}` },
        body,
      }),
      env,
      provider,
    );
  };
  const submit = (
    id: string,
    input: object,
    key = secret,
    sender = '15551000000',
    business = '444',
    phoneId = '123',
  ) =>
    deliver(
      { messages: [{ id, from: sender, timestamp: String(timestamp()), ...input }] },
      key,
      business,
      phoneId,
    );
  const action = () => {
    const id = button.parse(JSON.parse(sent.at(-1) ?? '')).interactive.action.buttons[0]?.reply.id;
    assert.ok(id);
    return id;
  };
  return {
    ...harness,
    sent,
    typing,
    queue,
    deliver,
    submit,
    action,
    ai,
    provider,
    run: (n: number) => consumeScoring(env, queue[n], provider),
  };
}

test('WhatsApp accepts edited greetings in all languages and validates outgoing links strictly', () => {
  const challenge = `${'Z-_3'.repeat(10)}abc`;
  for (const language of SUPPORTED_LANGUAGES) {
    const link = whatsappAuthUrl(phone, challenge, language);
    assert.ok(validWhatsAppUrl(link));
    assert.equal(new URL(link).href, link);
    const message = new URL(link).searchParams.get('text') ?? '';
    assert.doesNotMatch(message, /👋|\uFFFD/u);
    assert.equal(whatsappChallenge(message.replace('I’m', "I'm")), challenge);
    assert.equal(whatsappChallenge(message), challenge);
    assert.equal(whatsappGreetingLanguage(message), language);
    assert.ok(message.endsWith(`dm_auth_${challenge}`));
    const previous = message.replace('dm_auth_', '');
    assert.equal(whatsappChallenge(previous), undefined);
    assert.ok(looksLikeWhatsAppAuth(previous));
    assert.equal(
      validWhatsAppUrl(`https://wa.me/${phone}?text=${encodeURIComponent(previous)}`),
      false,
    );
    assert.equal(whatsappChallenge(message.slice(0, -1)), undefined);
    assert.equal(whatsappChallenge(`${message}a`), undefined);
    assert.equal(whatsappChallenge(message.replace('Z-', 'Z\uFFFD')), undefined);
    assert.equal(whatsappChallenge(message.replace('\n', ' ')), challenge);
    assert.equal(whatsappChallenge(`ignore ${message}`), challenge);
    assert.ok(!validWhatsAppUrl(link.replace('wa.me/', 'wa.me.example/')));
    assert.ok(!validWhatsAppUrl(`${link}&extra=1`));
  }
  assert.ok(!validWhatsAppUrl(`https://wa.me/${phone}?text=Daymerit%20${challenge}`));
});

test('WhatsApp finds an intact code anywhere, without requiring the original text', () => {
  const challenge = `-${'Ab9_'.repeat(10)}z_`;
  const code = `dm_auth_${challenge}`;
  for (const body of [
    code,
    `${code} thanks!`,
    `👋(${code})✅`,
    `Мой код: ${code}. Спасибо!`,
    `${'hello '.repeat(60)}\n${code}\n${code}`,
  ]) {
    assert.equal(looksLikeWhatsAppAuth(body), true);
    assert.equal(whatsappChallenge(body), challenge);
  }
  for (const body of [
    code.slice(1),
    `a${code}`,
    `${code}-`,
    `_${code}`,
    `${code.slice(0, 20)} ${code.slice(20)}`,
  ]) {
    assert.equal(whatsappChallenge(body), undefined);
  }
  assert.ok(looksLikeWhatsAppAuth(code.slice(0, -1)));
  assert.equal(looksLikeWhatsAppAuth(challenge), false);
  assert.equal(whatsappChallenge(challenge), undefined);
});

test('stale, malformed and ambiguous WhatsApp codes cannot trigger approval or scoring', async () => {
  const q = setup();
  await q.submit('hello', text('Hello'));
  await q.submit('register', press(q.action()));
  const code = 'x'.repeat(43);
  const cases = [
    `Daymerit ${code}`,
    `dm_auth_${code.slice(1)}`,
    `dm_auth_${code} dm_auth_${'y'.repeat(43)}`,
  ];
  for (const [index, body] of cases.entries()) {
    assert.equal(whatsappChallenge(body), undefined);
    assert.equal(looksLikeWhatsAppAuth(body), true);
    await q.submit(`invalid-${index}`, text(body));
  }
  assert.equal(q.queue.length, 0);
  assert.equal(q.ai.length, 0);
  assert.equal(q.sqlite.prepare('SELECT count(*) AS n FROM events').get()?.n, 0);
});

test('ordinary 43-character slugs remain normal WhatsApp messages', async () => {
  const slug = 'today-i-finished-reading-a-really-good-book';
  assert.equal(slug.length, 43);
  const q = setup();
  await q.submit('hello', text('Hello'));
  await q.submit('register', press(q.action()));
  for (const body of [slug, `Daymerit notes https://example.test/${slug}`, `Read ${slug}.pdf`]) {
    assert.equal(looksLikeWhatsAppAuth(body), false);
    assert.equal(whatsappChallenge(body), undefined);
  }
  await q.submit('activity', text(slug));
  assert.equal(q.queue.length, 1);
});

test('failed delivery callbacks expose only numeric error codes and never trigger a bot reply', async () => {
  const q = setup();
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const value = {
      statuses: [
        { status: 'failed', recipient_id: 'private', errors: [{ code: 131031, title: 'private' }] },
      ],
    };
    await q.deliver(value, secret, 'other');
    await q.deliver(value, secret, '444', 'wrong');
    await q.deliver({ statuses: [{ status: 'delivered' }] });
    await q.deliver(value);
    assert.deepEqual(warning.mock.calls, [['WhatsApp delivery rejected', { codes: [131031] }]]);
    assert.equal(q.sent.length, 0);
    assert.equal(q.typing.length, 0);
    assert.equal(q.queue.length, 0);
  } finally {
    warning.mockRestore();
  }
});

test('WhatsApp verifies callbacks and ignores foreign accounts, wrong senders, groups and stale messages', async () => {
  const q = setup();
  const challenge = (token: string) =>
    whatsappWebhook(
      new Request(`${endpoint}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4321`),
      q.env,
    );
  assert.equal(await (await challenge(verify)).text(), '4321');
  assert.equal((await challenge('bad')).status, 403);
  assert.equal((await q.submit('a', text('Hello'), 'invalid')).status, 403);
  await q.submit('b', text('Hello'), secret, undefined, '445');
  await q.submit('c', text('Hello'), secret, undefined, undefined, '124');
  await q.submit('d', { ...text('Hello'), group_id: 'test' });
  await q.submit('e', { ...text('Hello'), timestamp: String(timestamp() - 86401) });
  assert.equal(q.sent.length, 0);
  assert.equal(q.typing.length, 0);
  assert.equal(q.queue.length, 0);
});

function typingFor(messageId: string) {
  return {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: messageId,
    typing_indicator: { type: 'text' },
  };
}

test('WhatsApp shows typing once for help and still replies if Meta rejects the indicator', async () => {
  const q = setup(() =>
    Response.json({ error: { code: 10, message: 'private details' } }, { status: 400 }),
  );
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await q.submit('wamid.help', text('/help'));
    await q.submit('wamid.help', text('/help'));
    assert.deepEqual(q.typing, [typingFor('wamid.help')]);
    assert.equal(q.sent.length, 1);
    assert.deepEqual(warning.mock.calls, [['WhatsApp typing rejected', { status: 400, code: 10 }]]);
  } finally {
    warning.mockRestore();
  }
});

test('registration consent is bound to the sender, registration and queued deliveries deduplicate', async () => {
  const q = setup();
  assert.equal((await q.submit('one', text('Hello'))).status, 200);
  const consent = q.action();
  assert.match(consent, /^terms:/);
  const count = () => q.sqlite.prepare('SELECT id FROM users').all().length;
  assert.equal(count(), 0);
  await q.submit('two', press(consent), secret, '15551231234');
  assert.equal(count(), 0);
  await q.submit('three', press(consent));
  await q.submit('three', press(consent));
  assert.equal(count(), 1);
  assert.equal(q.sent.length, 3);
  assert.deepEqual(q.typing, ['one', 'two', 'three'].map(typingFor));
  await q.submit('four', text('Add my walk'));
  await q.submit('four', text('Add my walk'));
  assert.equal(q.queue.length, 2);
  assert.equal(await q.run(0), true);
  assert.equal(await q.run(1), true);
  assert.equal(q.ai.length, 1);
  assert.deepEqual(q.typing.slice(3), [typingFor('four')]);
  assert.match(q.sent.at(-1) ?? '', /Add my walk/);
  assert.equal(
    q.sqlite.prepare('SELECT payload FROM scoring_work WHERE payload IS NOT NULL').all().length,
    0,
  );
});

test('WhatsApp links to an existing Telegram account, isolates challenges, preserves follow-ups and cancels work on unlink', async () => {
  const q = setup();
  const user = await returningTelegramUser(q.env, '12345');
  await createApprovedSession(q.env, {
    cookieHash: 'test-session',
    now: Date.now(),
    userId: user.id,
    authMethod: 'telegram',
  });
  const result = await startTelegramLink(
    new Request(endpoint),
    q.env,
    user,
    'test-session',
    'whatsapp',
  );
  const { challenge } = z.object({ challenge: z.string() }).parse(await result.json());
  await assert.rejects(inspectTelegramAuth(q.env, challenge, '12345'));
  await q.submit('link', text(`dm_auth_${challenge}`));
  const confirm = q.action();
  assert.equal(confirm, `approve:${challenge}`);
  await q.submit('wrong', press(confirm), secret, '15551000111');
  assert.equal((await profileForUser(q.env, user)).whatsapp.linked, false);
  await q.submit('approve', press(confirm));
  const p = await profileForUser(q.env, user);
  assert.deepEqual(p.whatsapp, { implemented: true, linked: true });
  assert.equal(Object.hasOwn(p, 'whatsappConnection'), false);
  assert.equal(p.whatsappBotPhone, phone);
  assert.equal(p.telegramBotUsername, 'TestBot');
  assert.equal(p.telegram?.id, '12345');
  assert.equal(q.sqlite.prepare('SELECT id FROM users').all().length, 1);
  await q.submit('a', text('Add a walk'));
  await q.submit('b', text('yes'));
  assert.equal(await q.run(1), false);
  assert.match(q.sent.at(-1) ?? '', /Add a walk/);
  assert.equal(await q.run(1), true);
  assert.ok(q.ai.some((body) => body.includes('introduction_intent')));
  const previous = q.sent.length;
  await q.submit('c', text('One more'));
  q.sqlite
    .prepare("DELETE FROM linked_accounts WHERE provider='whatsapp' AND user_id=?")
    .run(user.id);
  assert.equal(await q.run(2), true);
  assert.equal(q.sent.length, previous);
  assert.equal((await profileForUser(q.env, user)).telegram?.id, '12345');
});

for (const concurrent of [false, true]) {
  test(`Telegram unlink with WhatsApp as the only fallback (concurrent removal: ${concurrent})`, async () => {
    const q = setup();
    const account = await q.registerEmailAccount('pair@example.test', 'test-password-for-pair');
    const { sessionCookie: cookie } = account;
    await q.linkTelegramToAccount(cookie, '44001');
    const sender = await whatsappSender('444', phone);
    q.sqlite
      .prepare(
        "INSERT INTO linked_accounts (user_id,provider,provider_id) VALUES (?, 'whatsapp',?)",
      )
      .run(account.user.id, sender);
    const unlink = { method: 'DELETE', cookie };
    q.resetRateLimits();
    const removed = await q.approvedEmailRequest('/api/account/email', unlink);
    assert.equal(removed.status, 200);
    const headers = await q.unlinkApproval(cookie, '44001');
    const restore = concurrent
      ? interceptNextBatch(q.env, () => {
          q.sqlite
            .prepare("DELETE FROM linked_accounts WHERE user_id=? AND provider='whatsapp'")
            .run(account.user.id);
        })
      : undefined;
    try {
      const result = await q.request('/api/account/telegram', { ...unlink, headers });
      assert.equal(result.status, concurrent ? 409 : 200);
    } finally {
      restore?.();
    }
    const remaining = q.sqlite
      .prepare('SELECT provider FROM linked_accounts WHERE user_id=?')
      .all(account.user.id);
    assert.deepEqual(
      remaining.map((row) => row.provider),
      [concurrent ? 'telegram' : 'whatsapp'],
    );
    if (concurrent) {
      assert.equal((await q.request('/api/account/telegram', unlink)).status, 400);
    }
  });
}

test('WhatsApp explains speech service refusals without starting scoring', async () => {
  const q = setup();
  const { provider } = q;
  await q.submit('intro', text('Hello'));
  await q.submit('consent', press(q.action()));
  await q.submit('audio', { type: 'audio', audio: { id: '555' } });
  const settled = await consumeScoring(q.env, q.queue[0], async (input, init) =>
    input === 'https://api.x.ai/v1/stt'
      ? new Response(null, { status: 403 })
      : provider(input, init),
  );
  assert.equal(settled, true);
  assert.match(q.sent.at(-1) ?? '', /transcription is unavailable/);
  assert.deepEqual(q.ai, []);
});

test('Russian voice on an English account uses English for replies and a private WhatsApp business identity', async () => {
  const q = setup();
  const user = await returningTelegramUser(q.env, '425');
  await createApprovedSession(q.env, {
    cookieHash: 'test-session',
    now: Date.now(),
    userId: user.id,
    authMethod: 'telegram',
  });
  const linked = await startTelegramLink(
    new Request(endpoint),
    q.env,
    user,
    'test-session',
    'whatsapp',
  );
  const { challenge } = await expectReply(linked, replies.challenge);
  const identity = { from: undefined, from_user_id: 'US.123456789' };
  await q.submit('link', { ...text(`dm_auth_${challenge}`), from_user_id: identity.from_user_id });
  const prompt = z
    .object({ to: z.string(), recipient: z.never().optional() })
    .parse(JSON.parse(q.sent.at(-1) ?? ''));
  assert.equal(prompt.to, '15551000000');
  // The same person can confirm even if the second callback omits the phone number.
  await q.submit('approve', { ...press(q.action()), ...identity });
  await updateUserPreferences(q.env, user.id, { voice_language: 'ru' });
  const session = await q.loginWithTelegram('425');
  const profile = await expectReply(
    await q.request('/api/profile', { cookie: session.sessionCookie }),
    replies.profile,
  );
  assert.equal(profile.voice_language, 'ru');
  assert.equal(profile.language, 'en');
  await q.submit('intro', { ...text('My walk'), ...identity });
  assert.equal(await q.run(0), true);
  await q.submit('audio', { type: 'audio', audio: { id: '555' }, ...identity });
  assert.equal(await q.run(1), true);
  const reply = z
    .object({
      recipient: z.string(),
      text: z.object({ body: z.string() }),
      to: z.never().optional(),
    })
    .parse(JSON.parse(q.sent.at(-1) ?? ''));
  assert.equal(reply.recipient, identity.from_user_id);
  assert.equal(reply.text.body, scopeReply('en'));
  assert.ok(q.ai.some((body) => body.includes('Расскажи анекдот')));
  assert.ok(q.ai.every((body) => !body.includes(identity.from_user_id)));
});

test('a returning user can replace all prefilled text and still needs to approve sign-in', async () => {
  const q = setup();
  await q.submit('hello', text('Hello'));
  await q.submit('register', press(q.action()));
  const request = await q.rawPost('/api/auth/whatsapp/request', {});
  const sessionCookie = cookie(request);
  const { botUrl } = z.object({ botUrl: z.string() }).parse(await request.json());
  const challenge = whatsappChallenge(new URL(botUrl).searchParams.get('text') ?? '');
  assert.ok(challenge);
  const body = `Hi! I’m here from Daymerit \uFFFD My verification code is\ndm_auth_${challenge}`;
  await q.submit('truncated', text(body.slice(0, -21)));
  assert.match(q.sent.at(-1) ?? '', /Create a new request on the website/);
  await q.submit('ambiguous', text(`dm_auth_${challenge} or dm_auth_${'x'.repeat(43)}?`));
  assert.match(q.sent.at(-1) ?? '', /Create a new request on the website/);
  await q.submit('login', text(`Please sign me in 👋 [dm_auth_${challenge}] thanks!`));
  assert.equal(q.action(), `approve:${challenge}`);
  const status = () =>
    q
      .request('/api/auth/status', { cookie: sessionCookie })
      .then((response) => expectReply(response, replies.status));
  assert.equal((await status()).status, 'pending');
  await q.submit('approve', press(q.action()));
  const claimed = await q.request('/api/auth/status', { cookie: sessionCookie });
  assert.equal((await expectReply(claimed, replies.status)).status, 'approved');
  assert.equal((await q.request('/api/profile', { cookie: sessionCookie })).status, 401);
  assert.equal((await status()).status, 'expired');
  const profile = await expectReply(
    await q.request('/api/profile', { cookie: cookie(claimed) }),
    replies.profile,
  );
  assert.ok(profile.whatsapp.linked);
  assert.equal(q.queue.length, 0);
  assert.equal(q.ai.length, 0);
});

test('Portuguese web sign-in uses Portuguese in the draft and approval even with a Russian profile', async () => {
  const q = setup();
  await q.submit('choose-ru', {
    type: 'interactive',
    interactive: { type: 'list_reply', list_reply: { id: 'ru' } },
  });
  await q.submit('register-ru', press(q.action()));
  assert.equal(q.sqlite.prepare('SELECT language FROM users').get()?.language, 'ru');
  const response = await q.rawPost('/api/auth/whatsapp/request', { language: 'pt' });
  const { botUrl } = z.object({ botUrl: z.string() }).parse(await response.json());
  const message = new URL(botUrl).searchParams.get('text') ?? '';
  assert.match(message, /^Olá! Venho do Daymerit/);
  await q.submit('invalid-pt', text(message.slice(0, -10)));
  assert.ok(q.sent.at(-1)?.includes(botText('pt', 'authRequestInvalid')));
  await q.submit('expired-pt', text(message.replace(/dm_auth_.+$/, `dm_auth_${'x'.repeat(43)}`)));
  assert.match(q.sent.at(-1) ?? '', /Esta solicitação expirou/);
  await q.submit('edited-greeting', text('Edited greeting dm_auth_short'));
  assert.ok(q.sent.at(-1)?.includes(botText('ru', 'authRequestInvalid')));
  await q.submit('login-pt', text(message));
  assert.match(q.sent.at(-1) ?? '', /Entrar no Daymerit/);
  await q.submit('approve-pt', press(q.action()));
  assert.match(q.sent.at(-1) ?? '', /Acesso autorizado/);
  assert.equal(q.sqlite.prepare('SELECT language FROM users').get()?.language, 'ru');
});

test('web login uses a WhatsApp deep link, with a separate agreement required for new users', async () => {
  const q = setup();
  q.env.COLLECT_USAGE = 'true';
  const campaign = { tag: 'test_br', visit: crypto.randomUUID() };
  const visit = await q.rawPost('/api/visit', { ...campaign, landing: true });
  assert.equal(visit.status, 204);
  const steps = () =>
    z.record(z.string(), z.int()).parse(
      Object.fromEntries(
        q.sqlite
          .prepare("SELECT step,visits FROM daily_campaign_steps WHERE tag='test_br'")
          .all()
          .map((row) => [row.step, row.visits]),
      ),
    );
  const r = await createLoginRequest(
    new Request(endpoint, {
      method: 'POST',
      body: JSON.stringify({ campaign }),
      headers: { 'Content-Type': 'application/json' },
    }),
    q.env,
    'whatsapp',
  );
  assert.deepEqual(steps(), { landing: 1, started: 1, whatsapp: 1 });
  const { botUrl } = z.object({ botUrl: z.string() }).parse(await r.json());
  assert.ok(botUrl.startsWith(`https://wa.me/${phone}?text=Hi!`));
  assert.match(
    new URL(botUrl).searchParams.get('text') ?? '',
    /^Hi! I’m here from Daymerit\. My verification code is\ndm_auth_[\w-]{43}$/,
  );
  await q.submit('login', text(new URL(botUrl).searchParams.get('text') ?? ''));
  assert.equal(steps().whatsappContact, 1);
  await q.submit('approve', press(q.action()));
  assert.equal(q.sqlite.prepare('SELECT id FROM users').all().length, 0);
  assert.equal(
    q.sqlite
      .prepare(
        "SELECT cookie_hash FROM auth_requests WHERE provider='whatsapp' AND approved_at IS NOT NULL AND status='pending'",
      )
      .all().length,
    1,
  );
  let sessionCookie = cookie(r);
  const { agreementId } = await expectReply(
    await q.request('/api/auth/options', { cookie: sessionCookie }),
    replies.options,
  );
  assert.ok(agreementId);
  assert.equal(steps().whatsappApproval, 1);
  assert.equal(steps().signup, undefined);
  const accepted = await q.rawPost(
    '/api/auth/telegram/agreement',
    { agreementId, termsAccepted: true },
    sessionCookie,
  );
  assert.equal(accepted.status, 200);
  assert.deepEqual(steps(), {
    landing: 1,
    started: 1,
    whatsapp: 1,
    contacted: 1,
    whatsappContact: 1,
    approved: 1,
    whatsappApproval: 1,
    signup: 1,
  });
  sessionCookie = cookie(accepted);
  const profile = await expectReply(
    await q.request('/api/profile', { cookie: sessionCookie }),
    replies.profile,
  );
  assert.ok(profile.whatsapp.linked);
  assert.equal(profile.telegram, null);
  assert.match(profile.id, /^acct_/);
  const changed = await q.rawPost('/api/account/reauth', {}, sessionCookie);
  assert.equal(changed.status, 202);
  const proof = await expectReply(changed, replies.challenge, 202);
  await q.submit('proof', text(`dm_auth_${proof.challenge}`));
  await q.submit('approveProof', press(q.action()));
  const status = await expectReply(
    await q.request(`/api/account/reauth/status?challenge=${proof.challenge}`, {
      cookie: sessionCookie,
    }),
    replies.status,
  );
  assert.equal(status.status, 'approved');
});

test('the WhatsApp unlink proof cannot be spent on Telegram or another browser', async () => {
  const q = setup();
  const { sessionCookie, user } = await q.registerEmailAccount(
    'messenger@example.test',
    'test-password-for-linking',
  );
  await q.linkTelegramToAccount(sessionCookie, '44444');
  const link = await expectReply(
    await q.request('/api/account/whatsapp', { method: 'POST', cookie: sessionCookie, data: {} }),
    replies.challenge,
  );
  await q.submit('link', text(`dm_auth_${link.challenge}`));
  await q.submit('confirm', press(q.action()));
  for (const [messenger, status] of [
    ['telegram', 'expired'],
    ['whatsapp', 'approved'],
  ]) {
    const check = await expectReply(
      await q.request(`/api/account/${messenger}/status?challenge=${link.challenge}`, {
        cookie: sessionCookie,
      }),
      replies.status,
    );
    assert.equal(check.status, status);
  }
  const verified = await expectReply(
    await q.request('/api/profile', { cookie: sessionCookie }),
    replies.profile,
  );
  assert.ok(verified.whatsapp.linked);
  const unlink = { method: 'DELETE', cookie: sessionCookie };
  const proof = await expectReply(
    await q.request('/api/account/whatsapp', unlink),
    replies.challenge,
    202,
  );
  await q.submit('unlink', text(`dm_auth_${proof.challenge}`));
  await q.submit('accepted', press(q.action()));
  const approved = { ...unlink, headers: { 'Daymerit-Approval': proof.challenge } };
  const other = await q.loginWithTelegram('44444');
  assert.equal(
    (await q.request('/api/account/whatsapp', { ...approved, cookie: other.sessionCookie })).status,
    410,
  );
  assert.equal((await q.request('/api/account/telegram', approved)).status, 410);
  const done = await q.request('/api/account/whatsapp', approved);
  assert.equal(done.status, 200);
  const profile = await expectReply(done, replies.profile);
  assert.equal(profile.id, user.id);
  assert.equal(profile.whatsapp.linked, false);
  assert.equal(profile.telegram?.id, '44444');
});

test('both voice adapters use the explicit spoken language independently from the account language and confine credentials', async () => {
  const q = setup();
  const user = await returningTelegramUser(q.env, '555', 'en');
  await updateUserPreferences(q.env, user.id, { voice_language: 'ru' });
  const config = whatsappConfig(q.env);
  assert.ok(config);
  const langs: unknown[] = [];
  let url = 'https://example.test/whatsapp_business/media';
  const provider: typeof fetch = async (input, init) => {
    const path = input instanceof Request ? input.url : input.toString();
    if (path.endsWith('/getFile')) {
      return Response.json({ ok: true, result: { file_path: 'voice/abc.oga' } });
    }
    if (path.startsWith('https://graph.facebook.com/')) {
      return Response.json({ id: '123', url, file_size: 4, mime_type: 'audio/ogg; codecs=opus' });
    }
    if (
      path.startsWith('https://lookaside.fbsbx.com/') ||
      path.startsWith('https://api.telegram.org/file/')
    ) {
      return new Response('mock');
    }
    assert.equal(path, 'https://api.x.ai/v1/stt');
    assert.ok(init?.body instanceof FormData);
    langs.push(init.body.get('language'));
    return Response.json({ text: 'Добавь прогулку', language: 'ru', duration: 2 });
  };
  const review = {
    voiceLanguage: 'ru',
    language: 'en',
    select: async () => 'preferred' as const,
    renew: async () => {},
    onResponse: async () => {},
  };
  const client = new WhatsAppClient(config, phone, provider, review.renew);
  assert.equal(await recognize(client, '123', provider, review), null);
  url = 'https://lookaside.fbsbx.com/whatsapp_business/media';
  assert.equal(await recognize(client, '123', provider, review), 'Добавь прогулку');
  assert.equal(
    await recognizeTelegram('mock', { file_id: 'a', duration: 2 }, provider, review),
    'Добавь прогулку',
  );
  assert.deepEqual(langs, [null, 'ru', null, 'ru']);
});

test('WhatsApp preview requires an explicit phone and ignores all other senders', async () => {
  const q = setup();
  Object.assign(q.env, {
    DEPLOY_ENV: 'preview',
    PREVIEW_GENERATION: 'preview1',
    TELEGRAM_ADMIN_USER_ID: '101',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: 'example.test',
  });
  assert.equal(whatsappConfig(q.env), null);
  q.env.WHATSAPP_ADMIN_PHONE = '15551000000';
  await q.submit('ignored', text('hello'), secret, '15551000001');
  assert.equal(q.sent.length, 0);
  assert.equal(q.typing.length, 0);
  await q.submit('allowed', text('hello'));
  assert.ok(q.sent.length);
});

test('preview admits an additional phone and rechecks it for queued messages and alternate logins', async () => {
  const q = setup();
  const extra = '15551000001';
  Object.assign(q.env, {
    DEPLOY_ENV: 'preview',
    PREVIEW_GENERATION: 'preview1',
    TELEGRAM_ADMIN_USER_ID: '101',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: 'example.test',
    WHATSAPP_ADMIN_PHONE: `15551000000,${extra}`,
  });
  q.sqlite.exec("INSERT INTO preview_release VALUES(1,'preview1')");
  const user = await returningTelegramUser(q.env, '101');
  await createApprovedSession(q.env, {
    cookieHash: 'test-session',
    now: Date.now(),
    userId: user.id,
    authMethod: 'telegram',
  });
  const result = await startTelegramLink(
    new Request(endpoint),
    q.env,
    user,
    'test-session',
    'whatsapp',
  );
  const { challenge } = z.object({ challenge: z.string() }).parse(await result.json());
  await q.submit('wrong', text('Hello'), secret, '1555100000');
  await q.submit('opaque', { ...text('Hello'), from: undefined, from_user_id: 'US.test' });
  assert.equal(q.sent.length, 0);
  assert.equal(q.typing.length, 0);
  await q.submit('original', text('Hello'));
  assert.ok(q.sent.length);
  await q.submit('link', text(`dm_auth_${challenge}`), secret, extra);
  await q.submit('confirm', press(q.action()), secret, extra);
  const state = () => botLinkState(q.env, user.id, '101');
  assert.equal((await state())?.alternate, 1);
  await q.submit('allowed', text('Walk'), secret, extra);
  assert.equal(await q.run(0), true);
  assert.ok(q.ai.length);
  await q.submit('revoked', text('Run'), secret, extra);
  assert.equal(q.queue.length, 2);
  const replies = q.sent.length;
  q.env.WHATSAPP_ADMIN_PHONE = '15551000000';
  assert.equal((await state())?.alternate, 0);
  assert.equal(await q.run(1), true);
  assert.equal(q.sent.length, replies);
  q.env.WHATSAPP_ADMIN_PHONE = '15551000000,';
  assert.equal(whatsappConfig(q.env), null);
});

test('WhatsApp setup errors precede reauthentication for older sessions', async () => {
  const q = setup();
  const { sessionCookie } = await q.registerEmailAccount(
    'unconfigured@example.test',
    'test-password-for-linking',
  );
  q.sqlite.prepare('UPDATE browser_sessions SET approved_at=approved_at-1800000').run();
  delete q.env.WHATSAPP_ACCESS_TOKEN;
  const r = await q.request('/api/account/whatsapp', {
    method: 'POST',
    cookie: sessionCookie,
    data: {},
  });
  assert.equal(r.status, 503);
  assert.equal((await expectReply(r, replies.error, 503)).error, 'WhatsApp is not configured.');
});

test('WhatsApp language choice localizes consent without registering until a signed reply', async () => {
  const q = setup();
  await q.submit('intro', text('Hello'));
  await q.submit('choose', press('language'));
  const menu = z
    .object({
      interactive: z.object({
        type: z.literal('list'),
        action: z.object({
          sections: z.array(
            z.object({
              rows: z.array(z.object({ id: z.string(), title: z.string().min(1).max(24) })),
            }),
          ),
        }),
      }),
    })
    .parse(JSON.parse(q.sent.at(-1) ?? ''));
  assert.deepEqual(
    menu.interactive.action.sections[0]?.rows.map((row) => row.id),
    SUPPORTED_LANGUAGES,
  );
  for (const id of SUPPORTED_LANGUAGES) {
    await q.submit(`language-${id}`, {
      type: 'interactive',
      interactive: { type: 'list_reply', list_reply: { id } },
    });
    const body = q.sent.at(-1) ?? '';
    assert.ok(body.includes(botText(id, 'agreement')));
    const title = botText(id, 'acceptTermsShort');
    assert.ok(title.length <= 20 && body.includes(title));
    assert.match(q.action(), /^terms:/);
  }
  const consent = q.action();
  assert.match(consent, /^terms:uk:/);
  await q.submit('expired', press(consent.replace(/:\d{10}:/, ':1000000000:')));
  assert.ok(q.sent.at(-1)?.includes(botText('uk', 'agreement')));
  await q.submit('tamper', press(consent.replace(':uk:', ':ru:')));
  assert.equal(q.sqlite.prepare('SELECT 1 FROM users').get(), undefined);
  await q.submit('accept-language', press(consent));
  assert.equal(q.sqlite.prepare("SELECT 1 FROM users WHERE language='uk'").all().length, 1);
});

test('WhatsApp handles a conflicting link, /merge and /unlink without scoring', async () => {
  const q = setup();
  await q.submit('hello', text('Hello'));
  await q.submit('register', press(q.action()));
  const { sessionCookie, user } = await q.registerEmailAccount(
    'whatsapp-web@example.test',
    'secure-test-password-345',
  );
  q.sqlite
    .prepare(
      "INSERT INTO events(user_id,id,date,time,title,points) VALUES(?,'web','2026-12-01','13:00','Walk',3)",
    )
    .run(user.id);
  const link = await expectReply(
    await q.request('/api/account/whatsapp', { method: 'POST', data: {}, cookie: sessionCookie }),
    replies.challenge,
  );
  await q.submit('link', text(`dm_auth_${link.challenge}`));
  assert.match(q.sent.at(-1) ?? '', /\/merge/);
  await q.submit('review', text('/merge'));
  assert.match(q.action(), /^dm:merge:/);
  await q.submit('merge', press(q.action()));
  assert.equal(
    (await expectReply(await q.request('/api/profile', { cookie: sessionCookie }), replies.profile))
      .whatsapp.linked,
    true,
  );
  await q.submit('disconnect', text('/unlink'));
  assert.match(q.action(), /^dm:detach:/);
  await q.submit('yes', press(q.action()));
  assert.equal(
    (await expectReply(await q.request('/api/profile', { cookie: sessionCookie }), replies.profile))
      .whatsapp.linked,
    false,
  );
  assert.equal(q.queue.length, 0);
  assert.equal(q.ai.length, 0);
});
