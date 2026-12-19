import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import {
  conversionSettings,
  prepareUpgrade,
  type UpgradeDatabase,
} from '../../scripts/release/schema-upgrade.js';
import { hash } from '../../src/server/core/crypto.js';
import { migrate } from '../helpers/migrations.js';

const id = 'acct_3617419f-7cdc-4fa8-83d9-bc1cb03b4485';
const address = 'synthetic@example.test';
const stats = 'acct_8c6485ed-bfca-4b33-a131-c6ef507eabac';
const settings = conversionSettings({
  TUTORIAL_ACCOUNT_ID: id,
  TUTORIAL_ACCOUNT_EMAIL: address,
  STATS_ACCOUNT_ID: '555',
  NEXT_STATS_ACCOUNT_ID: stats,
});

test('dashboard conversion preserves a UUID and only remaps a configured numeric owner', () => {
  const existing = { STATS_ACCOUNT_ID: stats };
  assert.deepEqual(conversionSettings(existing), existing);
  assert.throws(() => conversionSettings({ NEXT_STATS_ACCOUNT_ID: stats }));
  assert.throws(() => conversionSettings({ ...existing, NEXT_STATS_ACCOUNT_ID: stats }));
  assert.throws(() =>
    conversionSettings({ STATS_ACCOUNT_ID: '555', NEXT_STATS_ACCOUNT_ID: '123' }),
  );
});

function expanded() {
  const db = new DatabaseSync(':memory:');
  migrate(db, '', '0040');
  db.exec(`INSERT INTO users(id) VALUES('${id}'),('555');
    INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,password_scheme)
    VALUES('${id}','${address}','test','salt',1,'legacy-scrypt'),('555','keep@example.test','test','salt',1,'pbkdf2-hmac-v1');
    INSERT INTO events(id,date,time,title,points,user_id)
    VALUES('same','2025-01-02','11:00','sample',5,'${id}'),('same','2025-01-02','11:00','keep',7,'555');
    INSERT INTO linked_accounts VALUES('telegram','123','${id}'),('telegram','555','555');
    INSERT INTO bot_turns(id,user_id,chat_id,user_text) VALUES('telegram-123','${id}','123','remove');
    INSERT INTO bot_operations(id,arguments,result,turn_id) VALUES('op','{"userId":"${id}","name":"add_event"}','{}','telegram-123');
    INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at) VALUES(123,'processing',1,456,321);
    INSERT INTO scoring_work(update_id,user_id,sender_id,generation,payload,wake_after,created_at) VALUES(123,'${id}','123','production','{}',1,1);
    INSERT INTO browser_sessions(cookie_hash,request_hash,pending_until,expires_at,created_at,metadata,purpose,target_user_id)
      VALUES('request','hash',12,12,1,'{}','link','${id}');
    INSERT INTO user_rubrics(user_id,document) SELECT id,'{"notes":"","rules":[]}' FROM users;
    INSERT INTO oauth_grants VALUES('grant','${id}','client','scope','url',1,0);
    INSERT INTO oauth_tokens VALUES('token','grant','access',1,0);`);
  const runner: UpgradeDatabase = {
    async execute(sql, params) {
      db.prepare(sql).run(...params);
    },
    async blocked(sql) {
      return !!db.prepare(sql).get();
    },
  };
  return { db, runner };
}

test('the private exclusion is atomic, repeatable and silent, and reporting follows the original owner', async ({
  onTestFinished,
}) => {
  const { db, runner } = expanded();
  onTestFinished(() => db.close());
  db.prepare('INSERT INTO request_limits VALUES(?,1,100)').run(await hash(`browser-write:${id}`));
  db.exec("CREATE TRIGGER interrupt BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'retry'); END");
  await assert.rejects(prepareUpgrade(runner, settings, '987'), /retry/);
  assert.equal(db.prepare('SELECT count(*) n FROM events').get()?.n, 2);
  db.exec('DROP TRIGGER interrupt');
  await prepareUpgrade(runner, settings, '987');
  await prepareUpgrade(runner, settings, '987');
  await assert.rejects(prepareUpgrade(runner, settings, '988'));
  assert.equal(db.prepare('SELECT 1 FROM exclude_tutorial').get(), undefined);
  migrate(db, '0040', '0051');
  assert.deepEqual(
    db
      .prepare('SELECT id FROM users')
      .all()
      .map((row) => row.id),
    [stats],
  );
  assert.deepEqual(
    { ...db.prepare('SELECT user_id,title FROM events').get() },
    { user_id: stats, title: 'keep' },
  );
  assert.deepEqual(
    { ...db.prepare('SELECT user_id,sender_id,payload FROM scoring_work').get() },
    { user_id: null, sender_id: null, payload: null },
  );
  for (const table of [
    'browser_sessions',
    'auth_requests',
    'oauth_tokens',
    'oauth_grants',
    'bot_turns',
    'bot_operations',
    'request_limits',
    'mail_jobs',
  ]) {
    assert.equal(db.prepare(`SELECT 1 FROM ${table}`).get(), undefined, table);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('missing input, partial matches and changed schemes never authorize a deletion', async ({
  onTestFinished,
}) => {
  const { db, runner } = expanded();
  onTestFinished(() => db.close());
  await assert.rejects(prepareUpgrade(runner, {}, '987'), /credentials/);
  await assert.rejects(
    prepareUpgrade(runner, { ...settings, TUTORIAL_ACCOUNT_EMAIL: 'other@example.test' }, '987'),
  );
  await assert.rejects(
    prepareUpgrade(
      runner,
      { ...settings, TUTORIAL_ACCOUNT_ID: `acct_${crypto.randomUUID()}` },
      '987',
    ),
  );
  db.exec("UPDATE account_emails SET password_scheme='pbkdf2-hmac-v1'");
  await assert.rejects(prepareUpgrade(runner, settings, '987'));
  assert.equal(db.prepare('SELECT count(*) n FROM users').get()?.n, 2);
});
