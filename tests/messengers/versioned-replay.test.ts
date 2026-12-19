import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import { z } from 'zod';
import { hash } from '../../src/server/core/crypto.js';
import { Calendar } from '../../src/server/use-cases/calendar.js';
import { runTool } from '../../src/server/use-cases/bot/tool-execution.js';
import { bindTestDatabase } from '../database.js';
import { migrate } from '../helpers/migrations.js';
import { createTestBotService, fixture } from '../support.js';

// Pin the two historical add_event reader contracts here. These fixtures
// must also work in a shallow checkout, without executing code from Git.
const oldArgs = z.strictObject({
  title: z.string(),
  date: z.string(),
  time: z.string(),
  context: z.string(),
  description: z.string(),
  ruleId: z.string().min(1),
  rubricVersion: z.number(),
  quantity: z.number(),
  unitPoints: z
    .number()
    .nullish()
    .transform((n) => n ?? undefined),
  scoreReason: z
    .string()
    .nullish()
    .transform((s) => s ?? undefined),
});
const reader = {
  df7e412: oldArgs,
  '3d13b7a': oldArgs.extend({
    ruleId: oldArgs.shape.ruleId.nullable(),
    oneOffPoints: z
      .number()
      .nullish()
      .transform((n) => n ?? undefined),
  }),
};
const action = (title: string, score: number) => ({
  name: 'add_event',
  args: {
    title,
    date: '2026-03-19',
    time: '12:00',
    context: '',
    description: '',
    ruleId: null,
    rubricVersion: 1,
    quantity: 1,
    unitPoints: null,
    scoreReason: null,
    oneOffPoints: score,
  },
});
const actions = [action('Walk', 4), action('Rest', 0)];
const turnId = 'telegram-90';
const call = {
  type: 'function_call',
  name: 'batch_events',
  call_id: 'morning',
  arguments: JSON.stringify({ actions }),
};
const owner = 'acct_15c0c27e-5826-448d-a5a2-f2bcea7ef56b';

async function interruptedBatch() {
  const db = new DatabaseSync(':memory:');
  migrate(db, '', '0045');
  const operation = await hash(`${turnId}:batch:${await hash('morning')}:0`);
  const id = `tg-${operation}`;
  const args = reader['3d13b7a'].parse(actions[0]!.args);
  const event = { id, title: 'Walk', date: '2026-03-19', time: '12:00', points: 4, version: 1 };
  const result = { event, rule: null, quantity: 1 };
  db.exec(`INSERT INTO users(id,terms_accepted) VALUES('${owner}',1);
 INSERT INTO user_rubrics(user_id,document) VALUES('${owner}','{"notes":"","rules":[]}');
 INSERT INTO linked_accounts VALUES('telegram','987','${owner}');
 INSERT INTO bot_turns(id,user_id,chat_id,user_text) VALUES('${turnId}','${owner}','987','Log both');
 INSERT INTO daily_usage(user_id,channel,additions) VALUES('${owner}','telegram',1);
 INSERT INTO events(id,user_id,title,date,time,points) VALUES('${id}','${owner}','Walk','2026-03-19','12:00',4);`);
  db.prepare('INSERT INTO bot_operations(id,arguments,result,turn_id) VALUES(?,?,?,?)').run(
    operation,
    JSON.stringify({ userId: owner, name: 'add_event', args }),
    JSON.stringify(result),
    turnId,
  );
  migrate(db, '0045', '0051');
  const { env } = fixture(bindTestDatabase(db));
  env.COLLECT_USAGE = 'true';
  const { bot, profile } = await createTestBotService(env, '987');
  assert.equal(profile.id, owner);
  const calendar = new Calendar(env, owner, 'mcp');
  await calendar.updateActivity({ id, version: 1, changes: { title: 'Edited outside chat' } });
  return { db, bot, id, result, calendar };
}

test('df7e412 rejects the stored one-off batch before the second action', async ({
  onTestFinished,
}) => {
  const { db } = await interruptedBatch();
  onTestFinished(() => db.close());
  const parsed = z
    .array(z.strictObject({ name: z.literal('add_event'), args: reader.df7e412 }))
    .safeParse(actions);
  assert.equal(parsed.success, false);
  assert.equal(db.prepare('SELECT count(*) n FROM events').get()?.n, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM bot_operations').get()?.n, 1);
});

test('3d13b7a receipts survive migration and MCP edits, and that reader accepts new receipts', async ({
  onTestFinished,
}) => {
  const { db, bot, id, result, calendar } = await interruptedBatch();
  onTestFinished(() => db.close());
  const replay = () => runTool(bot, turnId, call, true);
  const outcome = await replay();
  assert.deepEqual(await replay(), outcome);
  const results = z
    .object({ results: z.array(z.object({ result: z.unknown() })) })
    .parse(outcome).results;
  assert.deepEqual(results[0]?.result, result);
  assert.equal((await calendar.getActivity(id)).version, 2);
  assert.equal((await calendar.getActivity(id)).title, 'Edited outside chat');
  const second = await hash(`${turnId}:batch:${await hash('morning')}:1`);
  const expected = JSON.stringify({
    userId: owner,
    name: 'add_event',
    args: reader['3d13b7a'].parse(actions[1]!.args),
  });
  assert.equal(
    db.prepare('SELECT arguments FROM bot_operations WHERE id=?').get(second)?.arguments,
    expected,
  );
  const changed = {
    ...call,
    arguments: JSON.stringify({ actions: [action('Changed', 5), actions[1]] }),
  };
  assert.match(JSON.stringify(await runTool(bot, turnId, changed, true)), /"status":409/);
  assert.equal(db.prepare('SELECT count(*) n FROM events').get()?.n, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM bot_operations').get()?.n, 2);
  assert.equal(db.prepare('SELECT sum(additions) n FROM daily_usage').get()?.n, 2);
});
