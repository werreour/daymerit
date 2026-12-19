import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BotStore } from '../../src/server/models/bot.js';
import { ensureUser } from '../helpers/accounts.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';

import { sqlRow } from '../support.js';
import { env, sqlite, seedScoringUser } from './scoring-fixture.js';
test('keeps thread memory on empty summaries', async () => {
  const userId = '952';
  const bot = await seedScoringUser(userId);
  // B14 #9b: empty ai.summarize output must not overwrite existing thread memory.
  sqlite
    .prepare('INSERT INTO bot_threads(id,chat_id,language,summary,user_id) VALUES(?,?,?,?,?)')
    .run('keep-summary-thread', '952', 'English', 'Important prior thread memory.', userId);
  sqlite
    .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
    .run(JSON.stringify({ notes: 'Small', rules: [] }), userId);
  await processScoringMessage({
    turnId: `telegram-${9524}`,
    chatId: 952,
    text: 'Quick follow up',
    bot,
    ai: {
      route: async () => ({ inScope: true, threadId: 'keep-summary-thread', language: 'English' }),
      respond: async () => ({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Noted.' }],
          },
        ],
      }),
      summarize: async () => '   ',
    },
    send: async () => {},
  });
  assert.equal(
    sqlRow(sqlite.prepare('SELECT summary FROM bot_threads WHERE id=?').get('keep-summary-thread'))
      .summary,
    'Important prior thread memory.',
  );
});
test('uses indexed thread ordering with deterministic ties', async () => {
  const userId = '952';
  await seedScoringUser(userId);
  const countingStore = new BotStore(env, userId);
  // The most recent thread breaks timestamp ties by descending ID.
  const updatedAt = Date.now();
  const insertThread = sqlite.prepare(
    'INSERT INTO bot_threads(id,chat_id,language,updated_at,user_id) VALUES(?,?,?,?,?)',
  );
  for (const id of ['tie-thread-a', 'tie-thread-b']) {
    insertThread.run(id, '952-tie', 'English', updatedAt, userId);
  }
  const latest = await countingStore.readLatestRecentThread('952-tie');
  assert.equal(latest?.id, 'tie-thread-b');
  const readThreadQueries: string[] = [];
  const planStore = new BotStore(
    {
      ...env,
      DB: {
        ...env.DB,
        prepare(query: string) {
          readThreadQueries.push(query);
          return env.DB.prepare(query);
        },
        batch: env.DB.batch.bind(env.DB),
        exec: env.DB.exec.bind(env.DB),
        withSession: env.DB.withSession.bind(env.DB),
        dump: env.DB.dump.bind(env.DB),
      },
    },
    userId,
  );
  await planStore.readLatestRecentThread('952-tie');
  assert.equal(readThreadQueries.length, 1);
  const threadPlan = sqlite
    .prepare(`EXPLAIN QUERY PLAN ${readThreadQueries[0]}`)
    .all(userId, '952-tie', 1)
    .map((row) => String(sqlRow(row).detail));
  assert.ok(
    threadPlan.some((detail) => detail.includes('INDEX bot_threads_user_chat_order')),
    `Unexpected readLatestRecentThread plan: ${threadPlan.join(' | ')}`,
  );
  assert.ok(
    !threadPlan.some((detail) => detail.includes('TEMP B-TREE')),
    `readLatestRecentThread must not require TEMP B-TREE: ${threadPlan.join(' | ')}`,
  );
});
test('rejects writes to deleted accounts', async () => {
  // Parent users EXISTS guard blocks ghost BotStore inserts/guide updates when users row is deleted.
  const ghostUserId = '953-ghost';
  await ensureUser(env, ghostUserId);
  sqlite.prepare('DELETE FROM users WHERE id=?').run(ghostUserId);
  const ghostStore = new BotStore(env, ghostUserId);
  await assert.rejects(
    ghostStore.commitOperation(
      { id: 'ghost-add-op', turnId: 'removed', name: 'add_event', args: { title: 'Ghost' } },
      {
        mutation: ghostStore.insertActivityForGuideStatement(
          'tg-ghost-evt',
          {
            date: '2026-12-08',
            time: '10:00',
            title: 'Ghost',
            points: 5,
            context: '',
            description: '',
          },
          1,
        ),
        result: { event: { id: 'tg-ghost-evt' } },
      },
    ),
    { status: 409 },
  );
  assert.equal(sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(ghostUserId).length, 0);
  assert.equal(
    sqlite.prepare('SELECT date FROM user_daily_summaries WHERE user_id=?').all(ghostUserId).length,
    0,
  );
  assert.equal(
    sqlite.prepare('SELECT id FROM bot_operations WHERE id=?').get('ghost-add-op'),
    undefined,
  );
  await assert.rejects(
    ghostStore.commitOperation(
      { id: 'ghost-guide-op', turnId: 'removed', name: 'update_rubric', args: { version: 1 } },
      {
        mutation: ghostStore.updateGuideStatement({ notes: 'Mutated', rules: [] }, 1),
        result: { version: 2 },
      },
    ),
    { status: 409 },
  );
  assert.equal(
    sqlRow(sqlite.prepare('SELECT version FROM user_rubrics WHERE user_id=?').get(ghostUserId))
      .version,
    1,
  );
});
