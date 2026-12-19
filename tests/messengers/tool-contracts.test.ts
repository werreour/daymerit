import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { BotStore } from '../../src/server/models/bot.js';
import { Calendar } from '../../src/server/use-cases/calendar.js';
import { tools } from '../../src/server/use-cases/bot/scoring-agent.js';
import { executeBotTool } from '../../src/server/use-cases/bot/tools.js';
import { utf8Bytes } from '../../src/server/use-cases/bot/state-budget.js';
import { botToolCallSchema } from '../../src/server/use-cases/bot/tool-definitions.js';
import { guide, parse } from '../../src/shared/schemas.js';

import { createTestBotService } from '../support.js';
import { env, sqlite, seedScoringUser } from './scoring-fixture.js';
function assertStrictObjectNodes(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      assertStrictObjectNodes(item);
    }
    return;
  }
  if (!node || typeof node !== 'object') {
    return;
  }
  const obj = node as Record<string, unknown>;
  assert.equal('$schema' in obj, false);
  if (obj.type === 'object' && obj.properties && typeof obj.properties === 'object') {
    const keys = Object.keys(obj.properties);
    assert.equal(obj.additionalProperties, false);
    assert.deepEqual(obj.required, keys);
    for (const forbidden of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId']) {
      assert.equal(forbidden in obj.properties, false);
    }
  }
  for (const value of Object.values(obj)) {
    assertStrictObjectNodes(value);
  }
}

async function testStrictToolSchemasAndNullNormalization(): Promise<void> {
  for (const tool of tools) {
    assertStrictObjectNodes(tool.parameters);
  }
  const findTool = tools.find((tool) => tool.name === 'find_events');
  const updateTool = tools.find((tool) => tool.name === 'update_rubric');
  assert.ok(findTool && updateTool);
  const fromSchema = findTool.parameters.properties.from as {
    type?: string | string[];
    anyOf?: { type?: string }[];
  };
  const fromAllowsNull =
    (Array.isArray(fromSchema.type) && fromSchema.type.includes('null')) ||
    Boolean(fromSchema.anyOf?.some((branch) => branch.type === 'null'));
  assert.equal(fromAllowsNull, true);
  const docSchema = updateTool.parameters.properties.document as {
    properties?: { notes?: { type?: string } };
  };
  assert.equal(docSchema.properties?.notes?.type, 'string');

  const { profile: strictUser, bot: strictBot } = await createTestBotService(env, '105');
  sqlite
    .prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,version,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
    )
    .run('strict-evt', '2026-12-08', '09:00', 'Initial Title', 3, '', '', 1, strictUser.id);

  await strictBot.openTurn({
    id: 'strict-turn',
    chatId: '105',
    text: 'Check strict null normalization',
  });
  const runStrictTool = (call: unknown) => strictBot.runTool(parse(botToolCallSchema, call));
  assert.throws(
    () =>
      parse(botToolCallSchema, {
        turnId: 'strict-turn',
        callId: 'extra-owner',
        name: 'read_rubric',
        args: {},
        ownerId: '999',
      }),
    { status: 400 },
  );
  const found = (await runStrictTool({
    turnId: 'strict-turn',
    callId: 'find-nulls',
    name: 'find_events',
    args: { from: null, to: null, query: null },
  })) as { events: { id: string }[] };
  assert.ok(found.events.some((event) => event.id === 'strict-evt'));

  const edited = (await runStrictTool({
    turnId: 'strict-turn',
    callId: 'edit-nulls',
    name: 'edit_event',
    args: {
      id: 'strict-evt',
      version: 1,
      changes: {
        date: null,
        time: null,
        title: null,
        points: 7,
        context: null,
        description: null,
      },
    },
  })) as { event: { title: string; date: string; points: number; version: number } };
  assert.equal(edited.event.points, 7);
  assert.equal(edited.event.title, 'Initial Title');
  assert.equal(edited.event.date, '2026-12-08');
  assert.equal(edited.event.version, 2);

  await assert.rejects(
    async () =>
      runStrictTool({
        turnId: 'strict-turn',
        callId: 'null-guide-notes',
        name: 'update_rubric',
        args: { version: 1, document: { notes: null, rules: [] } },
      }),
    { status: 400 },
  );
}

test('skips operation reads for read-only tools', async () => {
  const userId = '952';
  await seedScoringUser(userId);
  let operationLookups = 0;
  const countingStore = new BotStore(
    {
      ...env,
      DB: {
        ...env.DB,
        prepare(query: string) {
          if (query.includes('bot_operations')) {
            operationLookups++;
          }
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
  await countingStore.createOrReadTurn('ro-turn', '952', 'Read only turn');
  await executeBotTool(
    countingStore,
    parse(botToolCallSchema, { turnId: 'ro-turn', callId: 'ro-1', name: 'read_rubric', args: {} }),
  );
  await executeBotTool(
    countingStore,
    parse(botToolCallSchema, {
      turnId: 'ro-turn',
      callId: 'ro-2',
      name: 'find_events',
      args: { from: null, to: null, query: null, cursor: null, snapshot: null },
    }),
  );
  assert.equal(operationLookups, 0, 'Read-only tools must skip bot_operations lookup');
  await assert.rejects(
    executeBotTool(
      countingStore,
      parse(botToolCallSchema, {
        turnId: 'missing-turn',
        callId: 'ro-3',
        name: 'read_rubric',
        args: {},
      }),
    ),
    { status: 409 },
  );
});
test('calendar, MCP and bot enforce the same UTF-8 guide boundary', async () => {
  const userId = '952';
  await seedScoringUser(userId);
  const store = new BotStore(env, userId);
  const calendar = new Calendar(env, userId);
  await store.createOrReadTurn('ro-turn', userId, 'Read only turn');
  const content = { notes: '日'.repeat(19992), rules: [] };
  content.notes += 'a'.repeat(60_000 - utf8Bytes(JSON.stringify(content)));
  assert.equal(utf8Bytes(JSON.stringify(content)), 60_000);
  assert.ok(guide.safeParse(content).success);
  const save = sqlite.prepare('UPDATE user_rubrics SET document=? WHERE user_id=?');
  save.run(JSON.stringify(content), userId);
  const call = parse(botToolCallSchema, {
    turnId: 'ro-turn',
    callId: 'read',
    name: 'read_rubric',
    args: {},
  });
  assert.deepEqual(await executeBotTool(store, call), { ...content, version: 1 });
  assert.equal((await calendar.getGuide()).notes, content.notes);
  const tooLarge = { ...content, notes: `${content.notes}x` };
  assert.equal(guide.safeParse(tooLarge).success, false);
  await assert.rejects(calendar.saveGuide({ document: tooLarge, version: 1 }), { status: 400 });
  save.run(JSON.stringify(tooLarge), userId);
  await assert.rejects(store.readGuide(), { status: 400 });
  await assert.rejects(calendar.getGuide(), { status: 400 });
});
describe('bot concurrency, receipt idempotency, lease guards, and budget limits', () => {
  test(
    'validates strict tool schemas and null argument normalization',
    testStrictToolSchemasAndNullNormalization,
  );
});
