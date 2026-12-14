import assert from 'node:assert/strict';
import { test, afterEach } from 'vitest';
import { timestamp } from '../src/server/core/clock.js';
import { hash, sameSecret } from '../src/server/core/crypto.js';
import { allowPreviewEmail } from '../src/server/core/preview.js';
import { consumeScoring, telegramWebhook } from '../src/server/http/telegram/webhook.js';
import { recoverScoring } from '../src/server/models/scoring-work.js';
import { pruneBotHistory } from '../src/server/models/retention.js';
import { deleteAccount, ensureUser, acceptBotRegistration } from '../src/server/models/users.js';
import { BotStore } from '../src/server/models/bot.js';
import { fixture } from './support.js';

const handles: { close(): void }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});

function scoring() {
  const { env, sqlite } = fixture();
  handles.push(sqlite);
  const sent: { id: string; generation: string }[] = [];
  const secret = 'fake-secret';
  env.TELEGRAM_WEBHOOK_SECRET = secret;
  env.XAI_API_KEY = 'mock';
  env.SCORING_QUEUE = {
    async send(body) {
      sent.push(body);
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  const replies: string[] = [];
  let models = 0;
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.startsWith('https://api.x.ai/')) {
      models++;
      return Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: false, language: 'English', threadId: null }),
              },
            ],
          },
        ],
      });
    }
    assert.ok(url.startsWith('https://api.telegram.org/'));
    if (url.endsWith('/sendMessage')) {
      assert.ok(typeof init?.body === 'string');
      replies.push(init.body);
    }
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  function submit(id: number, sender = 123, text = 'hello', date = timestamp()) {
    const body = JSON.stringify({
      update_id: id,
      message: { date, text, from: { id: sender }, chat: { id: sender, type: 'private' } },
    });
    return telegramWebhook(
      new Request('https://ritm.test/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
        body,
      }),
      env,
      { fetcher: provider },
    );
  }
  const run = (i: number, fetcher: typeof fetch = provider) =>
    consumeScoring(env, sent[i], fetcher);
  return { env, sqlite, sent, submit, run, provider, replies, models: () => models };
}

test('scoring intake reserves the sender quota before queueing and leaves processing attempts intact', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await acceptBotRegistration(q.env, '456');
  const key = await hash('bot:123');
  const count = () =>
    q.sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count;
  await q.submit(100);
  await Promise.all(Array.from({ length: 14 }, (_, i) => q.submit(101 + i)));
  assert.equal(q.sent.length, 12);
  assert.equal(count(), 12);
  assert.equal(q.models(), 0);
  assert.equal(q.replies.length, 1);
  assert.equal(q.sqlite.prepare('SELECT count(*) n FROM scoring_work').get()?.n, 12);
  assert.equal(q.sqlite.prepare('SELECT sum(attempts) n FROM telegram_deliveries').get()?.n, 0);
  await q.submit(100);
  assert.equal(q.sent.length, 13);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 1);
  assert.equal(count(), 12);
  assert.equal((await q.submit(115, 123, '/start')).status, 200);
  assert.equal(q.replies.length, 3);
  assert.equal((await q.submit(116, 456)).status, 200);
  assert.equal(q.sent.length, 14);
});

test('a denied scoring update never creates an account or revives after the quota resets', async () => {
  const q = scoring();
  const key = await hash('bot:123');
  q.sqlite
    .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,12,?)')
    .run(key, timestamp() + 60);
  assert.equal((await q.submit(120)).status, 200);
  q.sqlite.prepare('UPDATE request_limits SET reset_at=0 WHERE key=?').run(key);
  await q.submit(120);
  assert.equal(q.sent.length, 0);
  assert.equal(q.replies.length, 1);
  assert.equal(q.sqlite.prepare('SELECT 1 FROM users').get(), undefined);
  assert.equal(q.sqlite.prepare('SELECT 1 FROM scoring_work').get(), undefined);
  await acceptBotRegistration(q.env, '123');
  await q.submit(121);
  assert.equal(q.sent.length, 1);
  assert.equal(q.sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count, 1);
});

test('first contact needs private acceptance before storage or scoring and can retry a failed acceptance', async () => {
  const q = scoring();
  await q.submit(130, 123, 'First message');
  assert.equal(q.sent.length, 0);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT * FROM scoring_work').get(), undefined);
  assert.equal(q.sqlite.prepare('SELECT * FROM users').get(), undefined);
  const prompt = q.replies[0] ?? '';
  assert.match(prompt, /\/terms/);
  assert.match(prompt, /\/privacy/);
  const data = prompt.match(/terms:\d+:[a-f0-9]+/)?.[0];
  assert.ok(data);
  const accept = (update: number, sender: number) =>
    telegramWebhook(
      new Request('https://ritm.test/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fake-secret' },
        body: JSON.stringify({
          update_id: update,
          callback_query: {
            id: 'test',
            from: { id: sender },
            message: { chat: { id: sender, type: 'private' }, message_id: 1 },
            data,
          },
        }),
      }),
      q.env,
      { fetcher: q.provider },
    );
  assert.equal((await accept(131, 456)).status, 200);
  assert.equal(q.sqlite.prepare('SELECT * FROM users').get(), undefined);
  q.sqlite.exec(
    "CREATE TRIGGER unavailable BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'outage'); END",
  );
  assert.equal((await accept(132, 123)).status, 503);
  q.sqlite.exec('DROP TRIGGER unavailable');
  assert.equal((await accept(132, 123)).status, 200);
  assert.equal(
    q.sqlite.prepare("SELECT terms_accepted FROM users WHERE id='123'").get()?.terms_accepted,
    1,
  );
  assert.equal(q.sent.length, 0);
  await q.submit(133);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 1);
});

test('a failed prompt retried after acceptance never sends pre-agreement text to scoring', async () => {
  const q = scoring();
  const reply = q.replies;
  const update = {
    update_id: 171,
    message: {
      date: timestamp(),
      text: 'hello',
      from: { id: 123 },
      chat: { id: 123, type: 'private' },
    },
  };
  const request = new Request('https://ritm.test/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fake-secret' },
    body: JSON.stringify(update),
  });
  const failed = await telegramWebhook(request, q.env, {
    fetcher: async () => {
      throw Error('offline');
    },
  });
  assert.equal(failed.status, 503);
  await acceptBotRegistration(q.env, '123');
  await q.submit(171);
  await q.submit(171);
  assert.equal(reply.length, 1);
  assert.equal(q.sent.length, 0);
  assert.equal(q.models(), 0);
});

test('durable handoff, duplicate and reordered wakeups, delivery fencing and unrelated senders', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await acceptBotRegistration(q.env, '456');
  let enqueue!: () => void;
  const held = new Promise<void>((resolve) => {
    enqueue = resolve;
  });
  q.env.SCORING_QUEUE = {
    async send(body) {
      q.sent.push(body);
      await held;
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  let acknowledged = false;
  const first = q.submit(1).then((response) => {
    acknowledged = true;
    return response;
  });
  while (!q.sent.length) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(acknowledged, false);
  enqueue();
  assert.equal((await first).status, 200);
  await q.submit(2);
  await q.submit(1);
  assert.equal(q.models(), 0);
  assert.deepEqual(q.sent[0], { id: '1', generation: 'production' });
  let release!: () => void;
  let notify!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const pending = q.run(1, async (input, init) => {
    if ((input instanceof Request ? input.url : input.toString()).startsWith('https://api.x.ai/')) {
      notify();
      await gate;
    }
    return q.provider(input, init);
  });
  await entered;
  assert.equal(await q.run(0), false);
  assert.equal((await q.submit(3, 123, '/start')).status, 200);
  assert.equal((await q.submit(4, 456)).status, 200);
  assert.equal(await q.run(3), true);
  release();
  assert.equal(await pending, false);
  assert.equal(await q.run(0), true);
  assert.equal(await q.run(1), true);
  assert.equal(await q.run(2), true);
  assert.equal(q.models(), 3);
  assert.equal(
    q.sqlite.prepare('SELECT COUNT(*) n FROM scoring_work WHERE payload IS NOT NULL').get()?.n,
    0,
  );
  assert.equal(
    q.sqlite.prepare("SELECT count(*) n FROM telegram_deliveries WHERE status='done'").get()?.n,
    4,
  );
  assert.ok(q.replies.some((body) => body.includes('"is_disabled":true')));
});

test('retry after failed enqueue or stale processing lease charges once, cannot replay deleted or expired work', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  const binding = q.env.SCORING_QUEUE!;
  q.env.SCORING_QUEUE = {
    send: async () => {
      throw Error('offline');
    },
  };
  assert.equal((await q.submit(11)).status, 503);
  q.env.SCORING_QUEUE = binding;
  assert.equal((await q.submit(11)).status, 200);
  assert.equal(
    await q.run(0, async () => {
      throw Error('simulated outage');
    }),
    false,
  );
  const counters = q.sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all();
  assert.equal(await q.run(0), true);
  assert.deepEqual(q.sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all(), counters);
  await q.submit(12);
  await deleteAccount(q.env, '123');
  assert.equal(await q.run(1), true);
  await q.submit(12);
  await q.submit(13, 123, 'old', timestamp() - 86401);
  assert.equal(q.sent.length, 2);
  assert.equal(q.sqlite.prepare('SELECT id FROM users').get(), undefined);
  assert.equal(q.models(), 1);
});

test('a configured Telegram admin does not restrict production scoring', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await acceptBotRegistration(q.env, '456');
  q.env.DEPLOY_ENV = 'production';
  q.env.TELEGRAM_ADMIN_USER_ID = '123';
  await q.submit(1, 456);
  assert.deepEqual(q.sent, [{ id: '1', generation: 'production' }]);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 1);
});

test('preview blocks incomplete configuration, old work and unrelated identities', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  q.env.DEPLOY_ENV = 'preview';
  assert.equal(allowPreviewEmail(q.env, 'a@example.test'), false);
  q.env.PREVIEW_ALLOWED_EMAIL_DOMAIN = '@example.test';
  q.env.PREVIEW_GENERATION = 'r1';
  assert.equal(allowPreviewEmail(q.env, 'a@example.test'), false);
  q.env.TELEGRAM_ADMIN_USER_ID = '123';
  assert.equal(allowPreviewEmail(q.env, 'A@EXAMPLE.TEST'), true);
  assert.equal(allowPreviewEmail(q.env, 'a@sub.example.test'), false);
  assert.equal((await q.submit(1)).status, 503);
  q.sqlite.exec("INSERT INTO preview_release VALUES(1,'r1')");
  await q.submit(2, 456);
  await q.submit(3);
  assert.deepEqual(q.sent, [{ id: '3', generation: 'r1' }]);
  q.sqlite.exec("UPDATE preview_release SET generation='r2'");
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT id FROM users WHERE id=456').get(), undefined);
});

test('retention prunes completed state, protects pending work and rejects a retired shortcut replay', async () => {
  const { env, sqlite } = scoring();
  await ensureUser(env, 'a');
  const store = new BotStore(env, 'a');
  const id = `shortcut-${'a'.repeat(32)}`;
  await store.createOrReadTurn(id, 'a', 'done');
  await store.createOrReadTurn('pending', 'a', 'active');
  sqlite
    .prepare("INSERT INTO bot_operations(id,arguments,result,turn_id) VALUES('op','{}','{}',?)")
    .run(id);
  sqlite.prepare('UPDATE bot_turns SET delivered=1 WHERE id=?').run(id);
  sqlite.exec(
    "INSERT INTO bot_threads(id,user_id,chat_id,language) VALUES('old','a','a','en'),('active','a','a','en'); UPDATE bot_turns SET thread_id='active' WHERE id='pending';",
  );
  const now = timestamp();
  await pruneBotHistory(env, now + 13 * 86400);
  assert.ok(await store.readTurn(id));
  await pruneBotHistory(env, now + 14 * 86400 + 1);
  assert.equal(await store.readTurn(id), null);
  assert.ok(await store.readTurn('pending'));
  assert.equal(sqlite.prepare('SELECT id FROM bot_threads').get()?.id, 'active');
  assert.equal(sqlite.prepare('SELECT id FROM bot_operations').get(), undefined);
  assert.ok(await store.readGuide());
  await assert.rejects(store.createOrReadTurn(id, 'a', 'done'), { status: 410 });
});
test('native secret comparison handles different UTF-8 byte lengths', () => {
  assert.equal(sameSecret('é', 'a'), false);
  assert.equal(sameSecret('é', 'é'), true);
  assert.equal(sameSecret('ab', 'ba'), false);
});

test('expiry waits for the current lease and retires an abandoned transcript without rerunning the model', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await q.submit(51);
  const now = timestamp();
  const store = new BotStore(q.env, '123');
  await store.createOrReadTurn('telegram-51', '123', 'queued');
  q.sqlite.prepare('UPDATE scoring_work SET created_at=? WHERE update_id=51').run(now - 86401);
  q.sqlite
    .prepare(
      'UPDATE telegram_deliveries SET attempts=1,lease_until=?,updated_at=? WHERE update_id=51',
    )
    .run(now + 90, now);
  await pruneBotHistory(q.env, now);
  assert.equal(await q.run(0), false);
  assert.equal((await store.readTurn('telegram-51'))?.completed_at, null);
  await pruneBotHistory(q.env, now + 91);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.equal(
    q.sqlite.prepare('SELECT status FROM telegram_deliveries WHERE update_id=51').get()?.status,
    'failed',
  );
  assert.ok((await store.readTurn('telegram-51'))?.completed_at);
});

test('scoring stops at three processing attempts even if transport delivers more copies', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await q.submit(52);
  const down: typeof fetch = async () => {
    throw Error('mock service offline');
  };
  for (const settled of [false, false, true, true]) {
    assert.equal(await q.run(0, down), settled);
  }
  const delivery = q.sqlite
    .prepare('SELECT attempts,status FROM telegram_deliveries WHERE update_id=52')
    .get();
  assert.equal(delivery?.attempts, 3);
  assert.equal(delivery?.status, 'failed');
  assert.equal(
    q.sqlite.prepare('SELECT payload FROM scoring_work WHERE update_id=52').get()?.payload,
    null,
  );
});

test('recovery wakes stranded work once per interval, tolerates corrupt predecessors and stops after completion', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123');
  await q.submit(61);
  await q.submit(62);
  q.sqlite.exec("UPDATE scoring_work SET payload='malformed' WHERE update_id=61");
  const now = timestamp();
  await recoverScoring(q.env, now);
  assert.equal(q.sent.length, 2);
  await recoverScoring(q.env, now + 1201);
  await recoverScoring(q.env, now + 1202);
  assert.equal(q.sent.length, 4);
  assert.equal(await q.run(3), false);
  assert.equal(await q.run(3), true);
  assert.equal(await q.run(2), true);
  await recoverScoring(q.env, now + 5000);
  assert.equal(q.sent.length, 4);
  assert.equal(q.models(), 1);
});

test('private stats is an owner-only control without account creation or AI', async () => {
  const q = scoring();
  q.env.STATS_ACCOUNT_ID = '123';
  await q.submit(301, 123, '/stats');
  assert.deepEqual(q.replies, []);
  assert.equal(q.sqlite.prepare("SELECT id FROM users WHERE id='123'").get(), undefined);
  q.sqlite.exec(
    "INSERT INTO users (id,terms_accepted) VALUES ('123',1),('789',1); INSERT INTO linked_accounts VALUES ('telegram','456','123')",
  );
  await q.submit(302, 456, '/stats');
  assert.equal(q.replies.length, 1);
  assert.match(q.replies[0] ?? '', /Users · 1/);
  await q.submit(303, 456, '/stats 7');
  q.sqlite.exec("UPDATE linked_accounts SET user_id='789' WHERE provider_id='456'");
  await q.submit(304, 456, '/stats');
  await q.submit(305, 123, '/stats');
  assert.equal(q.replies.length, 2);
  assert.match(q.replies[1] ?? '', /Last 7 days/);
  assert.match(q.replies[0] ?? '', /ritm.test\/stats/);
  assert.equal(q.models(), 0);
  assert.equal(q.sent.length, 0);
});
