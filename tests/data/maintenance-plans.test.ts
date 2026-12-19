import assert from 'node:assert/strict';
import { test } from 'vitest';
import { pruneBotHistory } from '../../src/server/models/retention.js';
import { pruneUsage } from '../../src/server/models/usage.js';
import { fixture } from '../support.js';

test('scheduled cleanup finds due rows through indexes without sorting history', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const prepare = env.DB.prepare.bind(env.DB);
  const plans: string[] = [];
  env.DB.prepare = (query) => {
    const rows = sqlite.prepare(`EXPLAIN QUERY PLAN ${query}`).all();
    plans.push(rows.map((row) => row.detail).join('\n'));
    return prepare(query);
  };
  await pruneBotHistory(env);
  await pruneUsage(env);
  const plan = plans.join('\n');
  assert.doesNotMatch(plan, /\bSCAN\b|TEMP B-TREE/);
  assert.match(plan, /INDEX delivery_abandoned \(updated_at</);
  assert.match(plan, /INDEX scoring_expiry \(completed_at=\? AND created_at</);
  assert.match(plan, /INDEX scoring_expiry \(completed_at</);
  assert.match(plan, /INDEX empty_threads \(updated_at</);
  assert.match(plan, /INDEX bot_turns_user_thread \(user_id=\? AND thread_id=/);
  assert.match(plan, /INDEX campaign_visits_expiry \(expires_at</);
  for (const table of ['daily_campaigns', 'daily_referrers', 'daily_usage']) {
    assert.ok(plan.includes(`SEARCH ${table} USING PRIMARY KEY (day<?)`), plan);
  }
});

test('one usage cleanup page stops inside a busy day and preserves the 30-day window', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<501)
    INSERT INTO daily_referrers(day,source,hits)
    SELECT date('now','-30 days'), 'source-' || n, 1 FROM seq;
    INSERT INTO daily_referrers VALUES(date('now','-29 days'),'keep',1);`);
  const count = () => sqlite.prepare('SELECT count(*) n FROM daily_referrers').get()?.n;
  await pruneUsage(env);
  assert.equal(count(), 2);
  await pruneUsage(env);
  assert.equal(count(), 1);
  assert.equal(sqlite.prepare('SELECT source FROM daily_referrers').get()?.source, 'keep');
});
