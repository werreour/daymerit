import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BotStore } from '../../src/server/models/bot.js';
import { pruneBotHistory } from '../../src/server/models/retention.js';
import {
  claimShortcutTurnLease,
  releaseShortcutTurnLease,
} from '../../src/server/models/shortcuts.js';
import { ensureUser } from '../helpers/accounts.js';
import { deleteAccount } from '../../src/server/models/users.js';
import { fixture } from '../support.js';

const retention = 7 * 86_400_000;

test('abandoned Shortcuts retain retry receipts for seven days and retire only keyed requests', async () => {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'a');
    const store = new BotStore(env, 'a', 'shortcuts', { keyed: true });
    const keyed = `shortcut-${'a'.repeat(32)}`;
    const unkeyed = `shortcut-${crypto.randomUUID()}`;
    const created = Date.now();
    await store.createOrReadTurn(keyed, 'shortcut:a', 'walk');
    await new BotStore(env, 'a', 'shortcuts').createOrReadTurn(unkeyed, 'shortcut:a', 'run');
    sqlite.prepare('UPDATE bot_turns SET created_at=?').run(created);
    sqlite
      .prepare(
        `INSERT INTO bot_operations(id,arguments,result,turn_id,user_id,operation)
      VALUES ('current','{"userId":"a","name":"add_event","args":{}}','{}',?,'a','add_event')`,
      )
      .run(keyed);
    const key = { id: 'current', turnId: keyed, name: 'add_event', args: {} };
    await pruneBotHistory(env, created + retention - 1);
    assert.ok(await store.readTurn(keyed));
    assert.ok(await store.readTurn(unkeyed));
    assert.ok(await store.readOperation(key));

    await pruneBotHistory(env, created + retention);
    assert.equal(await store.readTurn(keyed), null);
    assert.equal(await store.readTurn(unkeyed), null);
    assert.equal(await store.readOperation(key), null);
    assert.deepEqual(
      sqlite
        .prepare('SELECT id FROM expired_shortcut_keys')
        .all()
        .map((row) => row.id),
      [keyed],
    );
    await assert.rejects(store.createOrReadTurn(keyed, 'shortcut:a', 'walk'), { status: 410 });
    await deleteAccount(env, 'a');
    assert.equal(sqlite.prepare('SELECT id FROM expired_shortcut_keys').get(), undefined);
  } finally {
    sqlite.close();
  }
});

test('active Shortcuts lease protects old retries only for its owner until expiry', async () => {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'a');
    await ensureUser(env, 'b');
    const a = new BotStore(env, 'a', 'shortcuts');
    const b = new BotStore(env, 'b', 'shortcuts');
    await a.createOrReadTurn('shortcut-pending', 'shortcut:a', 'walk');
    await a.createOrReadTurn('shortcut-delivered', 'shortcut:a', 'run');
    await b.createOrReadTurn('shortcut-other', 'shortcut:b', 'swim');
    await new BotStore(env, 'a').createOrReadTurn('telegram-99', '123', 'active');
    await claimShortcutTurnLease(env, 'a', 94);
    const now = Date.now();
    sqlite
      .prepare(
        `UPDATE bot_turns SET created_at=?,
      completed_at=CASE WHEN id='shortcut-delivered' THEN ? END`,
      )
      .run(now - retention, now - retention);
    await pruneBotHistory(env, now);
    assert.ok(sqlite.prepare("SELECT id FROM bot_turns WHERE id='shortcut-pending'").get());
    assert.ok(sqlite.prepare("SELECT id FROM bot_turns WHERE id='shortcut-delivered'").get());
    assert.equal(await b.readTurn('shortcut-other'), null);

    await pruneBotHistory(env, now + 95000);
    assert.equal(await a.readTurn('shortcut-pending'), null);
    assert.equal(await a.readTurn('shortcut-delivered'), null);
    assert.equal(
      sqlite.prepare("SELECT id FROM bot_turns WHERE id='telegram-99'").get(),
      undefined,
    );
  } finally {
    sqlite.close();
  }
});

test('abandoned Shortcuts cleanup seeks the partial expiry index and the exact lease key', async () => {
  const { env, sqlite } = fixture();
  try {
    const prepare = env.DB.prepare.bind(env.DB);
    await ensureUser(env, 'a');
    sqlite.exec(
      `INSERT INTO bot_turns(channel,id,user_id,chat_id,user_text,created_at) VALUES('shortcuts','shortcut-old','a','a','walk',(unixepoch()-8*86400)*1000)`,
    );
    const plans: string[] = [];
    env.DB.prepare = (text) => {
      if (/from bot_turns (indexed by|where)/i.test(text.replaceAll('"', ''))) {
        plans.push(
          sqlite
            .prepare(`EXPLAIN QUERY PLAN ${text}`)
            .all()
            .map((row) => row.detail)
            .join('\n'),
        );
      }
      return prepare(text);
    };
    await pruneBotHistory(env);
    const plan = plans.join('\n');
    assert.match(plan, /SEARCH bot_turns USING (?:COVERING )?INDEX unlinked_age/);
    assert.match(plan, /SEARCH bot_turns USING (?:COVERING )?INDEX bot_turns_expiry/);
    assert.match(plan, /SEARCH request_limits .*key=/);
    assert.match(plan, /SEARCH shortcut_leases .*user_id=/);
    assert.doesNotMatch(plan, /SCAN bot_turns|TEMP B-TREE/);
  } finally {
    sqlite.close();
  }
});

test('only the current claim can release a lease, and deleted owners cannot reacquire it', async () => {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'a');
    const oldWorker = sqlite.prepare(
      "INSERT INTO request_limits(key,count,reset_at) VALUES('shortcut-inflight:a',1,(unixepoch()+60)*1000)",
    );
    oldWorker.run();
    assert.equal(await claimShortcutTurnLease(env, 'a', 60), null);
    sqlite.exec('DELETE FROM request_limits');
    const stale = await claimShortcutTurnLease(env, 'a', 60);
    assert.ok(stale);
    assert.equal(oldWorker.run().changes, 0);
    sqlite.exec('UPDATE shortcut_leases SET deadline=0');
    const current = await claimShortcutTurnLease(env, 'a', 60);
    assert.ok(current);
    assert.notEqual(current, stale);
    await releaseShortcutTurnLease(env, 'a', stale);
    assert.equal(await claimShortcutTurnLease(env, 'a', 60), null);
    await deleteAccount(env, 'a');
    assert.equal(sqlite.prepare('SELECT * FROM shortcut_leases').get(), undefined);
    assert.equal(await claimShortcutTurnLease(env, 'a', 60), null);
    assert.equal(oldWorker.run().changes, 0);
  } finally {
    sqlite.close();
  }
});
