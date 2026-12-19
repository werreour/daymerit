import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BotStore } from '../../src/server/models/bot.js';
import { pruneBotHistory } from '../../src/server/models/retention.js';
import worker from '../../src/server/worker-handlers.js';
import { fixture } from '../support.js';
import { ensureUser } from '../helpers/accounts.js';

const week = 7 * 86_400_000;
test('expired content is unavailable even before the next cleanup pass', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  await ensureUser(env, 'owner');
  const now = Date.now();
  const store = new BotStore(env, 'owner', 'shortcuts', { keyed: true });
  const id = `shortcut-${'b'.repeat(32)}`;
  await store.createOrReadTurn(id, 'owner', 'private');
  sqlite.prepare("UPDATE bot_turns SET completed_at=?,reply='private'").run(now - week);
  assert.equal(await store.readTurn(id), null);
  await assert.rejects(store.createOrReadTurn(id, 'owner', 'private'), { status: 410 });
  assert.equal(await store.updateTurnState({ id, state: ['late'] }), false);
  await pruneBotHistory(env, now - 1);
  assert.ok(sqlite.prepare('select id from bot_turns').get());
  await pruneBotHistory(env, now);
  assert.equal(sqlite.prepare('select id from bot_turns').get(), undefined);
  assert.ok(sqlite.prepare('select id from expired_shortcut_keys').get());
});

test('a late binding, a live delivery and another account survive tied expiry batches', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  for (const user of ['owner', 'other']) {
    await ensureUser(env, user);
  }
  const now = Date.now();
  const insert = sqlite.prepare(
    `INSERT INTO bot_turns(channel,id,user_id,chat_id,user_text,created_at) VALUES('telegram',?,?,'chat','private',?)`,
  );
  for (let i = 1; i <= 231; i++) {
    insert.run(`telegram-${i}`, 'owner', now - week);
  }
  insert.run('telegram-301', 'other', now - week + 1);
  sqlite
    .prepare(
      "INSERT INTO bot_threads(id,user_id,chat_id,summary,language,updated_at) VALUES('t','owner','chat','useful','en',?)",
    )
    .run(now - week);
  sqlite
    .prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,lease_until,updated_at) VALUES('1','telegram','0:1','processing',?,?)",
    )
    .run(now + 5, now);
  sqlite.exec("UPDATE bot_turns SET delivery_id='1' WHERE id='telegram-1'");
  sqlite.exec(
    "INSERT INTO events(id,user_id,date,time,title,points) VALUES('e','owner','2026-01-01','10:00','walk',3)",
  );
  const prepare = env.DB.prepare.bind(env.DB);
  let moved = false;
  env.DB.prepare = (query) => {
    if (!moved && /^delete from bot_turns\b/i.test(query.replaceAll('"', ''))) {
      sqlite.exec("UPDATE bot_turns SET thread_id='t' WHERE id='telegram-10'");
      moved = true;
    }
    return prepare(query);
  };
  await pruneBotHistory(env, now);
  const ids = () =>
    sqlite
      .prepare('SELECT id FROM bot_turns ORDER BY id')
      .all()
      .map((row) => row.id);
  assert.deepEqual(ids(), ['telegram-1', 'telegram-10', 'telegram-301']);
  assert.equal(sqlite.prepare('SELECT is_empty FROM bot_threads').get()?.is_empty, 0);
  sqlite.prepare("UPDATE bot_turns SET completed_at=? WHERE thread_id='t'").run(now - week);
  await pruneBotHistory(env, now + week - 1);
  assert.deepEqual(ids(), ['telegram-10']);
  await pruneBotHistory(env, now + week);
  assert.deepEqual(ids(), []);
  assert.equal(sqlite.prepare('SELECT id FROM bot_threads').get(), undefined);
  assert.equal(sqlite.prepare('SELECT id FROM events').get()?.id, 'e');
});

test('an idle installation catches up without any new logins or deliveries', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1201)
 INSERT INTO request_limits SELECT i,1,1 FROM n;
 INSERT INTO request_limits VALUES('live',1,(unixepoch()+5000)*1000);
 INSERT INTO auth_requests(provider,cookie_hash,request_hash,metadata,pending_until,expires_at,created_at)
 VALUES('telegram','old','late','{}',1,1,1),('telegram','current','ok','{}',(unixepoch()+5000)*1000,(unixepoch()+5000)*1000,1);
 INSERT INTO email_challenges(hash,purpose,email,language,expires_at,created_at) VALUES('old','register','test@example.test','en',1,1);`);
  env.SCORING_QUEUE = {
    async send() {
      throw Error('Unexpected queued work');
    },
  };
  await worker.scheduled({ cron: '*/5 * * * *' }, env);
  assert.deepEqual(
    sqlite
      .prepare('SELECT key FROM request_limits')
      .all()
      .map((r) => r.key),
    ['live'],
  );
  assert.deepEqual(
    sqlite
      .prepare('SELECT request_hash FROM auth_requests')
      .all()
      .map((r) => r.request_hash),
    ['ok'],
  );
  assert.equal(sqlite.prepare('SELECT hash FROM email_challenges').get(), undefined);
});
