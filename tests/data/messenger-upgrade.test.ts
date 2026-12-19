import { bindTestDatabase } from '../database.js';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import { migrate } from '../helpers/migrations.js';
import { receiveDelivery } from '../../src/server/models/deliveries.js';
import { fixture } from '../support.js';
import { enqueueScoring } from '../../src/server/models/scoring-work.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { botLimitEntry } from '../../src/server/use-cases/messaging/intake.js';

test('legacy receipt conversion requires proof of a matching account and parent', ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0045');
  db.exec(`INSERT INTO users(id) VALUES('a'),('b');
 INSERT INTO bot_turns(id,chat_id,user_id,user_text) VALUES('telegram-1','1','b','test');
 INSERT INTO bot_operations(id,arguments,result) VALUES('op','{"userId":"a","name":"add_event","args":{}}','{}');
 SAVEPOINT conversion;`);
  assert.throws(() => migrate(db, '0045', '0046'), /NOT NULL/);
  db.exec("ROLLBACK TO conversion; UPDATE bot_operations SET turn_id='telegram-1'");
  assert.throws(() => migrate(db, '0045', '0046'), /FOREIGN KEY/);
  db.exec('ROLLBACK TO conversion;RELEASE conversion');
  assert.ok(db.prepare("SELECT 1 FROM bot_operations WHERE id='op'").get());
});

test('delivery migration preserves leases, signed IDs, sequence gaps and exact receipts', ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0047');
  const envelope = '{"userId":"a", "name":"add_event","args":{"x":1}}';
  db.exec(`INSERT INTO delivery_integration VALUES(1,'555');
 INSERT INTO users(id) VALUES('a');
 INSERT INTO whatsapp_messages(sequence,digest) VALUES(2,'digest'),(3,'unknown');
 INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at,rate_admitted)
 VALUES(-2,'processing',1,789,123,1),(12,'done',2,0,234,1);
 INSERT INTO scoring_work(sequence,update_id,generation,user_id,sender_id,payload,wake_after,created_at)
 VALUES(19,-2,'production','a','dc:test','{}',10,1);
 UPDATE sqlite_sequence SET seq=100 WHERE name='scoring_work';
 INSERT INTO bot_turns(rowid,id,user_id,chat_id,user_text) VALUES(9,'telegram-12','a','12','first'),(77,'discord-2','a','dc:test','second');`);
  db.prepare(
    "INSERT INTO bot_operations(id,arguments,result,turn_id,user_id,operation) VALUES('op',?,'{}','discord-2','a','add_event')",
  ).run(envelope);
  db.exec('SAVEPOINT upgrade');
  assert.throws(() => migrate(db, '0047', '0048'), /CHECK constraint/);
  db.exec("ROLLBACK TO upgrade; INSERT INTO delivery_providers VALUES(3,'whatsapp');");
  migrate(db, '0047', '0048');
  assert.equal(
    db.prepare("SELECT seq FROM sqlite_sequence WHERE name='scoring_work'").get()?.seq,
    100,
  );
  assert.equal(
    db.prepare("SELECT external_key FROM messenger_deliveries WHERE id='12'").get()?.external_key,
    '555:12',
  );
  assert.deepEqual(
    {
      ...db
        .prepare(
          "SELECT delivery_id,channel,sequence,lease_until FROM bot_turns t JOIN messenger_deliveries d ON d.id=t.delivery_id WHERE t.id='discord-2'",
        )
        .get(),
    },
    { delivery_id: '-2', channel: 'discord', sequence: 77, lease_until: 789 },
  );
  assert.equal(
    db.prepare("SELECT arguments FROM bot_operations WHERE id='op'").get()?.arguments,
    envelope,
  );
  db.exec("UPDATE messenger_deliveries SET status='failed' WHERE id='-2'");
  assert.ok(
    db.prepare("SELECT completed_at FROM bot_turns WHERE id='discord-2'").get()?.completed_at,
  );
  db.exec("DELETE FROM bot_turns WHERE id='discord-2'");
  assert.equal(db.prepare('SELECT * FROM bot_operations').get(), undefined);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a crash after reservation or queue binding still produces one job and one charge', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const account = await acceptBotRegistration(env, '123');
  const reserve = () => receiveDelivery(env, 'telegram', '789:42');
  const id = await reserve();
  assert.equal(await reserve(), id);
  assert.notEqual(await receiveDelivery(env, 'discord', '789:42'), id);
  assert.notEqual(await receiveDelivery(env, 'telegram', '888:42'), id);
  const jobs: unknown[] = [];
  env.SCORING_QUEUE = {
    async send(job) {
      jobs.push(job);
      if (jobs.length === 1) {
        throw Error('offline');
      }
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 1 } } };
    },
  };
  const admit = () =>
    enqueueScoring(
      env,
      { deliveryId: id, accountId: account.id, senderId: '123', update: { update_id: 42 } },
      botLimitEntry('scoring', '123'),
    );
  sqlite.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON scoring_work BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  );
  await assert.rejects(admit(), /interrupt/);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM request_limits').get()?.n, 0);
  sqlite.exec('DROP TRIGGER interrupt');
  await assert.rejects(admit(), /offline/);
  await admit();
  assert.deepEqual(jobs, [
    { id, generation: 'production' },
    { id, generation: 'production' },
  ]);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM scoring_work').get()?.n, 1);
  assert.equal(sqlite.prepare('SELECT count FROM request_limits').get()?.count, 1);
});

test('only a verified redelivery can bind a settled digest without surviving provider evidence', async ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0047');
  db.exec(`INSERT INTO whatsapp_messages(sequence,digest) VALUES(20,'digest');
    INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at,rate_admitted)
    VALUES(-20,'processing',3,650,600,1);
    SAVEPOINT conversion`);
  assert.throws(() => migrate(db, '0047', '0051'), /CHECK constraint/);
  db.exec("ROLLBACK TO conversion; UPDATE telegram_deliveries SET status='done'");
  migrate(db, '0047', '0051');
  assert.equal(db.prepare('SELECT provider FROM messenger_deliveries').get()?.provider, null);
  const { env } = fixture(bindTestDatabase(db));
  assert.equal(await receiveDelivery(env, 'discord', 'digest'), '-20');
  assert.deepEqual(
    { ...db.prepare('SELECT provider,status,attempts,updated_at FROM messenger_deliveries').get() },
    { provider: 'discord', status: 'done', attempts: 3, updated_at: 600000 },
  );
  assert.equal(db.prepare('SELECT count(*) n FROM messenger_deliveries').get()?.n, 1);
});
