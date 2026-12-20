import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, vi } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { sweepExpired } from '../../src/server/models/expiry.js';
import { findApprovedAccountSessionByCookieHash } from '../../src/server/models/sessions.js';
import { deleteAccount } from '../../src/server/models/users.js';
import { bindTestDatabase } from '../database.js';
import { migrate } from '../helpers/migrations.js';
import { fixture } from '../support.js';

const current = 'acct_458adf9e-cc1e-4e16-b297-863da7800c07';
const token = `dm_sc_${'s'.repeat(43)}`;
const legacy = '1234';

function preCutover() {
  const db = new DatabaseSync(':memory:');
  migrate(db, '', '0049');
  db.exec(`INSERT INTO users(id,terms_accepted,created_at) VALUES
    ('1234',1,'2040-01-02 03:04:05.678'),('5678',1,'2000-01-01 01:01:01'),('${current}',1,'2020-01-01');
  INSERT INTO user_rubrics(user_id,document) SELECT id,'{"notes":"","rules":[]}' FROM users;
  INSERT INTO linked_accounts(provider,provider_id,user_id) VALUES('telegram','5678','1234'),('telegram','1234','5678');
  INSERT INTO events(id,date,time,title,points,user_id) VALUES
    ('same','2040-01-01','10:00','5678',3,'1234'),('same','2040-01-01','10:00','1234',5,'5678');
  INSERT INTO browser_sessions(cookie_hash,user_id,auth_method,sender_id,created_at,approved_at,expires_at)
    VALUES('cookie','1234','telegram','5678',1,2,2200000000);
  INSERT INTO auth_requests(provider,purpose,request_hash,pending_until,expires_at,created_at,target_user_id,merge_owner,session_hash)
    VALUES('telegram','link','pending',300,300,1,'1234','5678','cookie');
  INSERT INTO shortcut_leases VALUES('5678','lease',2200000000123);`);
  return db;
}

function allocation(db: DatabaseSync, id: string) {
  const value = db
    .prepare('SELECT account_id FROM account_rekey WHERE previous_id=?')
    .get(id)?.account_id;
  assert.ok(typeof value === 'string');
  assert.match(value, /^acct_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  return value;
}

test('retries reuse the mapping, retain concurrent writes and preserve dates, ownership and sender IDs', async ({
  onTestFinished,
}) => {
  const db = preCutover();
  onTestFinished(() => db.close());
  migrate(db, '0049', '0050');
  const first = allocation(db, legacy);
  const second = allocation(db, '5678');
  assert.equal(allocation(db, current), current);
  assert.notEqual(first, second);
  db.exec(`INSERT INTO users(id) VALUES('late');
 UPDATE events SET version=2,points=4 WHERE user_id='1234';
 INSERT INTO mail_jobs(user_id,id,email,language,kind,generation,created_at,expires_at) VALUES('late','mail','a@example.test','en','removed','production',1,500);
 UPDATE auth_requests SET merge_owner='missing';
 SAVEPOINT cutover`);
  const late = allocation(db, 'late');
  assert.throws(() => migrate(db, '0050', '0051'), /CHECK/);
  db.exec("ROLLBACK TO cutover; UPDATE auth_requests SET merge_owner='5678'");
  assert.equal(allocation(db, legacy), first);
  migrate(db, '0050', '0052');
  db.exec('RELEASE cutover');
  assert.equal(db.prepare('SELECT user_id FROM mail_jobs').get()?.user_id, late);
  assert.deepEqual(
    { ...db.prepare('SELECT target_user_id,merge_owner,approved_at FROM auth_requests').get() },
    { target_user_id: first, merge_owner: second, approved_at: null },
  );
  assert.deepEqual(
    { ...db.prepare('SELECT user_id,deadline FROM shortcut_leases').get() },
    { user_id: second, deadline: 2200000000123 },
  );
  assert.equal(
    db.prepare("SELECT user_id FROM linked_accounts WHERE provider_id='1234'").get()?.user_id,
    second,
  );
  const { env } = fixture(bindTestDatabase(db));
  const session = await findApprovedAccountSessionByCookieHash(env, 'cookie', 2200000000000 - 1);
  assert.equal(session?.user?.id, first);
  assert.equal(session?.session.sender_id, '5678');
  assert.equal(session?.user?.created_at, '2040-01-02 03:04:05.678');
  assert.equal(await findApprovedAccountSessionByCookieHash(env, 'cookie', 2200000000000), null);
  assert.ok(!JSON.stringify(session?.user).includes(legacy));
  assert.equal(
    db.prepare('SELECT created_at FROM users WHERE id=?').get(first)?.created_at,
    Date.parse('2040-01-02T03:04:05.678Z'),
  );
  const event = db.prepare(
    "SELECT date,title,points,version FROM events WHERE user_id=? AND id='same'",
  );
  assert.deepEqual(
    { ...event.get(first) },
    { date: '2040-01-01', title: '5678', points: 4, version: 2 },
  );
  assert.deepEqual(
    { ...event.get(second) },
    { date: '2040-01-01', title: '1234', points: 5, version: 1 },
  );
  assert.equal(
    db.prepare('SELECT points FROM user_daily_summaries WHERE user_id=?').get(first)?.points,
    4,
  );
  assert.throws(() => db.exec('UPDATE users SET created_at=8640000000000001'), /CHECK/);
  assert.throws(() => db.exec('UPDATE users SET terms_accepted=2'), /CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('migrated Shortcuts replay delivered turns and reject expired keys without contacting AI', async ({
  onTestFinished,
}) => {
  const db = preCutover();
  onTestFinished(() => {
    db.close();
    vi.unstubAllGlobals();
  });
  const turn = async (key: string) => `shortcut-${(await hash(`${legacy}:${key}`)).slice(0, 32)}`;
  const id = await turn('active');
  db.prepare("INSERT INTO shortcut_tokens(user_id,token_hash,created_at) VALUES('1234',?,1)").run(
    await hash(token),
  );
  db.prepare("INSERT INTO expired_shortcut_keys(id,user_id) VALUES(?,'1234')").run(
    await turn('expired'),
  );
  db.prepare(
    `INSERT INTO bot_turns(id,user_id,chat_id,user_text,reply,delivered,memory_saved,channel,keyed_shortcut)
 VALUES(?,'1234','shortcut:1234','walk','Saved.',1,1,'shortcuts',1)`,
  ).run(id);
  const args = ', "name":"add_event","args":{"title":"1234"}}';
  db.prepare(
    `INSERT INTO bot_operations(id,user_id,turn_id,operation,arguments,result)
 VALUES('op','1234',?,'add_event',?,'{}')`,
  ).run(id, `{"userId":"1234"${args}`);
  const key = await hash('shortcut-user-day:1234');
  db.prepare('INSERT INTO request_limits VALUES(?,2,2200000000)').run(key);
  migrate(db, '0049', '0050');
  const owner = allocation(db, legacy);
  migrate(db, '0050', '0052');
  const deadline = Date.now() + 60000;
  db.prepare("INSERT INTO shortcut_leases(user_id,claim_id,deadline) VALUES(?,'active',?)").run(
    owner,
    deadline,
  );
  migrate(db, '0052', '0053');
  assert.equal(
    db
      .prepare("SELECT deadline FROM shortcut_leases WHERE user_id=? AND claim_id='active'")
      .get(owner)?.deadline,
    deadline,
  );
  assert.equal(db.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count, 2);
  db.prepare('DELETE FROM shortcut_leases WHERE user_id=?').run(owner);
  assert.equal(
    db.prepare("SELECT arguments FROM bot_operations WHERE id='op'").get()?.arguments,
    `{"userId":"${owner}"${args}`,
  );
  const { env, fetch } = fixture(bindTestDatabase(db));
  env.XAI_API_KEY = 'test-only';
  const outbound = vi.fn(() => {
    throw Error('Unexpected request');
  });
  vi.stubGlobal('fetch', outbound);
  const replay = (key: string) =>
    fetch('https://ritm.test/shortcuts/message', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ text: 'walk' }),
    });
  const result = await replay('active');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { reply: 'Saved.', links: [] });
  assert.equal((await replay('expired')).status, 410);
  assert.equal(outbound.mock.calls.length, 0);
  assert.equal(db.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count, 4);
  assert.equal(db.prepare('SELECT count(*) n FROM bot_turns').get()?.n, 1);
  await deleteAccount(env, owner);
  assert.equal(db.prepare('SELECT 1 FROM request_limits WHERE key=?').get(key), undefined);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE title='1234'").get());
});

test('late history cleanup cannot block unrelated expiry batches', async ({ onTestFinished }) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec(`INSERT INTO messenger_deliveries(id,provider,external_key,status,updated_at)
 VALUES('job','telegram','one','done',0),('turn','telegram','two','done',0),('old','telegram','three','failed',0);
 INSERT INTO scoring_work(delivery_id,provider,generation,wake_after,created_at,completed_at) VALUES('job','telegram','production',0,1,1);
 INSERT INTO users(id) VALUES('owner');
 INSERT INTO bot_turns(id,chat_id,user_id,user_text,channel,delivery_id) VALUES('saved','1','owner','walk','telegram','turn');
 INSERT INTO request_limits VALUES('expired',1,0)`);
  await sweepExpired(env);
  assert.equal(sqlite.prepare('SELECT 1 FROM request_limits').get(), undefined);
  assert.deepEqual(
    sqlite
      .prepare('SELECT id FROM messenger_deliveries ORDER BY id')
      .all()
      .map((row) => row.id),
    ['job', 'turn'],
  );
});

test('expiry advances past a full page of referenced receipts with equal timestamps', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<500)
 INSERT INTO messenger_deliveries(id,provider,external_key,status,updated_at)
 SELECT i,'telegram',i,'done',1 FROM n;
 INSERT INTO scoring_work(delivery_id,provider,generation,wake_after,created_at,completed_at)
 SELECT id,'telegram','production',1,1,1 FROM messenger_deliveries;
 INSERT INTO messenger_deliveries(id,provider,external_key,status,updated_at)
 VALUES('later','telegram','later','done',1);`);
  await sweepExpired(env, Date.now(), 2);
  assert.equal(
    sqlite.prepare("SELECT id FROM messenger_deliveries WHERE id='later'").get(),
    undefined,
  );
  assert.equal(sqlite.prepare('SELECT count(*) n FROM messenger_deliveries').get()?.n, 500);
});
