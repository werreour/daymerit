import assert from 'node:assert/strict';
import { test } from 'vitest';
import { timestamp } from '../src/server/core/clock.js';
import { BotStore } from '../src/server/models/bot.js';
import { pruneBotHistory } from '../src/server/models/retention.js';
import { claimShortcutTurnLease } from '../src/server/models/shortcuts.js';
import { deleteAccount, ensureUser } from '../src/server/models/users.js';
import { fixture } from './support.js';

const retention = 14 * 86400;

test('abandoned Shortcuts retain retry receipts for 14 days and retire only keyed requests', async () => {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'a');
    const store = new BotStore(env, 'a');
    const keyed = `shortcut-${'a'.repeat(32)}`;
    const unkeyed = `shortcut-${crypto.randomUUID()}`;
    const created = timestamp();
    await store.createOrReadTurn(keyed, 'shortcut:a', 'walk');
    await store.createOrReadTurn(unkeyed, 'shortcut:a', 'run');
    sqlite.prepare("UPDATE bot_turns SET created_at=datetime(?,'unixepoch')").run(created);
    sqlite
      .prepare(
        `INSERT INTO bot_operations(id,arguments,result,turn_id,created_at)
      VALUES ('current','{"userId":"a"}','{}',?,datetime(?,'unixepoch')),
             ('legacy','{"userId":"a"}','{}',NULL,datetime(?,'unixepoch'))`,
      )
      .run(keyed, created, created - retention);
    await pruneBotHistory(env, created + retention - 1);
    assert.ok(await store.readTurn(keyed));
    assert.ok(await store.readTurn(unkeyed));
    assert.ok(await store.readOperation('current'));
    assert.ok(await store.readOperation('legacy'));

    await pruneBotHistory(env, created + retention);
    assert.equal(await store.readTurn(keyed), null);
    assert.equal(await store.readTurn(unkeyed), null);
    assert.equal(await store.readOperation('current'), null);
    assert.equal(await store.readOperation('legacy'), null);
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
    const a = new BotStore(env, 'a');
    const b = new BotStore(env, 'b');
    await a.createOrReadTurn('shortcut-pending', 'shortcut:a', 'walk');
    await a.createOrReadTurn('shortcut-delivered', 'shortcut:a', 'run');
    await b.createOrReadTurn('shortcut-other', 'shortcut:b', 'swim');
    await a.createOrReadTurn('telegram-99', '123', 'active');
    await claimShortcutTurnLease(env, 'a', 95);
    const now = timestamp();
    sqlite
      .prepare(
        `UPDATE bot_turns SET created_at=datetime(?,'unixepoch'),
      completed_at=CASE WHEN id='shortcut-delivered' THEN ? END`,
      )
      .run(now - retention, now - retention);
    await pruneBotHistory(env, now);
    assert.ok(await a.readTurn('shortcut-pending'));
    assert.ok(await a.readTurn('shortcut-delivered'));
    assert.equal(await b.readTurn('shortcut-other'), null);

    await pruneBotHistory(env, now + 95);
    assert.equal(await a.readTurn('shortcut-pending'), null);
    assert.equal(await a.readTurn('shortcut-delivered'), null);
    assert.ok(await a.readTurn('telegram-99'));
  } finally {
    sqlite.close();
  }
});

test('abandoned Shortcuts cleanup seeks the partial expiry index and the exact lease key', async () => {
  const { env, sqlite } = fixture();
  try {
    const prepare = env.DB.prepare.bind(env.DB);
    let plan = '';
    env.DB.prepare = (text) => {
      if (text.startsWith('DELETE FROM bot_turns') && text.includes('created_at')) {
        plan = sqlite
          .prepare(`EXPLAIN QUERY PLAN ${text}`)
          .all()
          .map((row) => row.detail)
          .join('\n');
      }
      return prepare(text);
    };
    await pruneBotHistory(env);
    assert.match(plan, /SEARCH bot_turns USING INDEX bot_turns_abandoned_shortcuts/);
    assert.match(plan, /SEARCH request_limits .*key=/);
    assert.doesNotMatch(plan, /SCAN bot_turns|TEMP B-TREE/);
  } finally {
    sqlite.close();
  }
});
