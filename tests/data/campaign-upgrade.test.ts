import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import { migrate } from '../helpers/migrations.js';

test('legacy campaign receipts and new landing metrics coexist across the upgrade', ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '0000', '0053');
  const legacy = () =>
    db.prepare("INSERT INTO campaign_visits(digest,tag,expires_at) VALUES(?,'test',?)");
  const expires = Date.now() + 86400000;
  legacy().run('before', expires);
  migrate(db, '0053', '0054');
  legacy().run('old-worker', expires);
  db.prepare(
    "INSERT INTO campaign_visits(digest,tag,expires_at,steps) VALUES('new','test',?,'{}')",
  ).run(expires);
  db.exec("UPDATE campaign_visits SET converted=1 WHERE digest='before'");
  assert.equal(db.prepare("SELECT views FROM daily_campaigns WHERE tag='test'").get()?.views, 3);
  assert.deepEqual(
    db
      .prepare('SELECT step,visits FROM daily_campaign_steps')
      .all()
      .map((row) => [row.step, row.visits]),
    [['landing', 1]],
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
