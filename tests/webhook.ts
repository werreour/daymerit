import assert from 'node:assert/strict';
import type { ModelItem } from '../src/server/bot/ai-types.js';
import { changeLinks, processScoringMessage } from '../src/server/bot/scoring-agent.js';
import { telegramWebhook } from '../src/server/bot/webhook.js';
import { database } from './database.js';
import worker from './support.js';
let dbCalls = 0,
  telegramCalls = 0;
const { DB, sqlite } = database(() => {
  dbCalls++;
});
const env = {
  DB,
  TELEGRAM_WEBHOOK_SECRET: 'secret'.repeat(10),
  TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_ALLOWED_USER_IDS: '123',
  XAI_API_KEY: 'test-key',
  APP_TOKEN: 'internal'.repeat(8),
  ASSETS: { fetch: () => new Response('asset') },
};
const update = {
  update_id: 100,
  message: {
    message_id: 1,
    from: { id: 123, language_code: 'en' },
    chat: { id: 123, type: 'private' },
    text: '/start',
  },
};
const request = (data: unknown = update, secret = env.TELEGRAM_WEBHOOK_SECRET) =>
  new Request('https://daymerit.io/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
let fail = false;
const fetcher: typeof fetch = async (url) => {
  assert.ok(
    (typeof url === 'string' ? url : url instanceof URL ? url.href : url.url).startsWith(
      'https://api.telegram.org/',
    ),
  );
  telegramCalls++;
  if (fail) throw new Error('Temporary outage');
  return Response.json({ ok: true, result: { message_id: 1 } });
};
const dispatch = (req: Request) => worker.fetch(req, env);
const handle = (req: Request) => telegramWebhook(req, env, dispatch, { fetcher });
assert.equal((await handle(request(update, ''))).status, 403);
assert.equal((await handle(request(update, 'wrong'))).status, 403);
assert.equal(dbCalls, 0);
assert.equal(telegramCalls, 0);
assert.equal(
  (await worker.fetch(request(update, ''), env)).status,
  403,
  'Public /webhook routed through authentication',
);
assert.equal((await handle(request(null))).status, 400);
assert.equal(
  (await handle(request({ ...update, message: { ...update.message, from: { id: 0 } } }))).status,
  200,
);
assert.equal(dbCalls, 0);
assert.equal(telegramCalls, 0, 'Invalid sender IDs stay silent');
assert.equal(
  (
    await handle(
      request({ ...update, message: { ...update.message, chat: { id: -1, type: 'group' } } }),
    )
  ).status,
  200,
);
assert.equal(dbCalls, 0);
assert.equal((await handle(request())).status, 200);
assert.equal(telegramCalls, 1);
assert.equal((await handle(request())).status, 200);
assert.equal(telegramCalls, 1, 'Duplicate delivery does not send twice');
sqlite
  .prepare('INSERT INTO telegram_deliveries(update_id,lease_until,updated_at) VALUES(?,?,?)')
  .run(101, Math.floor(Date.now() / 1000) + 180, 0);
assert.equal(
  (await handle(request({ ...update, update_id: 101 }))).status,
  503,
  'Active delivery is not processed concurrently',
);
sqlite.prepare('UPDATE telegram_deliveries SET lease_until=0 WHERE update_id=101').run();
assert.equal(
  (await handle(request({ ...update, update_id: 101 }))).status,
  200,
  'Expired delivery resumes',
);
fail = true;
for (const status of [503, 503, 200])
  assert.equal((await handle(request({ ...update, update_id: 102 }))).status, status);
assert.equal(
  sqlite.prepare('SELECT status,attempts FROM telegram_deliveries WHERE update_id=102').get()!
    .attempts,
  3,
);
const before = telegramCalls;
assert.equal((await handle(request({ ...update, update_id: 102 }))).status, 200);
assert.equal(telegramCalls, before, 'Permanent failure is not retried indefinitely');
const call = (id: string, name: string, result: unknown): ModelItem[] => [
  { type: 'function_call', call_id: id, name },
  { type: 'function_call_output', call_id: id, output: JSON.stringify(result) },
];
const state = [
  ...call('a', 'add_event', { event: { date: '2026-12-05' } }),
  ...call('b', 'edit_event', { event: { date: '2026-12-06' }, previousDate: '2026-12-05' }),
  ...call('c', 'delete_event', { deleted: { date: '2026-12-04' } }),
  ...call('d', 'update_rubric', { version: 2 }),
  ...call('e', 'add_event', { error: 'Failed' }),
  ...call('f', 'find_events', { events: [{ date: '2026-12-03' }] }),
];
const links = changeLinks(state);
assert.equal(links.length, 4);
assert.ok(links.includes('https://daymerit.io/?screen=rubric'));
assert.ok(links.some((x) => x.includes('date=2026-12-04')));
assert.ok(
  changeLinks(state, 'http://127.0.0.1:8766').every((x) => x.startsWith('http://127.0.0.1:8766/')),
);
// Check the actual confirmation path persists and sends links after a checkpointed mutation.
let delivered = '';
let savedReply = '';
await processScoringMessage({
  update: { update_id: 200 },
  userId: '123',
  chatId: 123,
  text: 'Record activity',
  send: async (text) => {
    delivered = text;
  },
  ai: {
    route: async () => ({ inScope: true, threadId: null, language: 'English' }),
    respond: async () => {
      throw Error('Must not call model');
    },
    summarize: async () => '',
  },
  api: async (path, data) => {
    if (path.endsWith('/turn'))
      return {
        turn: {
          id: 'saved',
          delivered: 0,
          memory_saved: 0,
          state: [
            ...call('a', 'add_event', { event: { date: '2026-12-05' } }),
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Recorded +2.' }],
            },
          ],
          routing: { inScope: true, threadId: null, language: 'English' },
        },
        threads: [],
        recent: [],
        rubric: { notes: '', rules: [], version: 1 },
      };
    if (path.endsWith('/route'))
      return { thread: { id: 'saved', language: 'English', summary: '' }, history: [] };
    if (path.endsWith('/state') && data.reply)
      savedReply = typeof data.reply === 'string' ? data.reply : '';
    return {};
  },
});
assert.ok(delivered.includes('https://daymerit.io/?view=day&date=2026-12-05'));
assert.equal(delivered, savedReply);
const read = async (path: string, etag?: string | null) =>
  worker.fetch(
    new Request('https://daymerit.io' + path, {
      headers: {
        Authorization: 'Bearer ' + env.APP_TOKEN,
        ...(etag ? { 'If-None-Match': etag } : {}),
      },
    }),
    env,
  );
const snapshot = await read('/api/events');
assert.equal(snapshot.status, 200);
const etag = snapshot.headers.get('ETag');
assert.ok(etag);
assert.equal((await read('/api/events', etag)).status, 304);
sqlite
  .prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  )
  .run('etag-test', '2026-12-05', '12:00', 'Test', 2, '', '', '123');
const changed = await read('/api/events', etag);
assert.equal(changed.status, 200);
assert.notEqual(changed.headers.get('ETag'), etag);
assert.equal((await changed.json()).events.length, 1);
const guide = await read('/api/rubric');
assert.equal(guide.status, 200);
assert.equal((await read('/api/rubric', guide.headers.get('ETag'))).status, 304);
// A stale attempt finishing after another attempt claims the lease must not
// overwrite that newer attempt's state.
const stale = await telegramWebhook(request({ ...update, update_id: 104 }), env, dispatch, {
  fetcher: async () => {
    sqlite
      .prepare(
        "UPDATE telegram_deliveries SET attempts=2,lease_until=?,status='processing' WHERE update_id=104",
      )
      .run(Math.floor(Date.now() / 1000) + 180);
    return Response.json({ ok: true, result: { message_id: 1 } });
  },
});
assert.equal(stale.status, 200);
assert.equal(
  sqlite.prepare('SELECT status FROM telegram_deliveries WHERE update_id=104').get()?.status,
  'processing',
);
sqlite.close();
console.log('Webhook security, deduplication, bounded retries, and change links passed.');
