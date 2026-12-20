import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { z } from 'zod';
import { BotStore } from '../../src/server/models/bot.js';
import { ensureUser } from '../helpers/accounts.js';
import type { Ai } from '../../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../../src/server/integrations/xai/responses.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import { type BotService } from '../../src/server/use-cases/bot/service.js';
import { type EventInput } from '../../src/shared/schemas.js';

import { createTestBotService, sqlRow } from '../support.js';
import { env, sqlite, seedScoringUser, makeWalkArgs } from './scoring-fixture.js';
async function testCommitOperationRaces(): Promise<void> {
  await ensureUser(env, '101');
  const store = new BotStore(env, '101');
  const turnId = 'turn-a';
  await store.createOrReadTurn(turnId, '101', 'edit');
  sqlite
    .prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,version,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
    )
    .run('race-evt', '2026-12-08', '09:00', 'Initial', 3, '', '', 1, '101');

  const editA: EventInput = {
    date: '2026-12-08',
    time: '09:00',
    title: 'Winner Edit',
    points: 4,
    context: '',
    description: '',
  };
  const initial = { ...editA, title: 'Initial', points: 3 };
  const editB: EventInput = { ...editA, title: 'Conflicting Edit', points: 9 };
  const argsA = { name: 'edit_event', turnId, args: { id: 'race-evt', version: 1, edit: 'A' } };
  const argsB = { name: 'edit_event', turnId, args: { id: 'race-evt', version: 1, edit: 'B' } };
  const resultA = { event: { id: 'race-evt', ...editA, version: 2 } };
  const resultB = { event: { id: 'race-evt', ...editB, version: 2 } };

  const committed = await store.commitOperation(
    { id: 'op-noop', ...argsA },
    {
      mutation: store.updateActivityStatement('race-evt', 1, editA, initial),
      result: resultA,
    },
  );
  assert.deepEqual(committed, resultA);
  const key = { id: 'op-noop', ...argsA };
  const other = new BotStore(env, 'other');
  await assert.rejects(other.readOperation(key), { status: 409 });
  await assert.rejects(store.readOperation({ ...key, turnId: 'turn-b' }), { status: 409 });
  await assert.rejects(store.readOperation({ ...key, name: 'delete_event' }), { status: 409 });
  await assert.rejects(
    store.readOperation({ ...key, args: { version: 1, id: 'race-evt', edit: 'A' } }),
    { status: 409 },
  );

  // Version is now 2, so the losing batch matches 0 rows without throwing; mismatched args must 409.
  await assert.rejects(
    store.commitOperation(
      { id: 'op-noop', ...argsB },
      {
        mutation: store.updateActivityStatement('race-evt', 1, editB, initial),
        result: resultB,
      },
    ),
    { status: 409 },
  );
  // Identical retry on the 0-row path replays the committed winner receipt.
  assert.deepEqual(
    await store.commitOperation(
      { id: 'op-noop', ...argsA },
      {
        mutation: store.updateActivityStatement('race-evt', 1, editA, initial),
        result: resultA,
      },
    ),
    resultA,
  );

  // Conflicting concurrent insert hits UNIQUE on events.id; catch path must return 409, not 500.
  const addArgsA = { name: 'add_event', turnId, args: { title: 'Add A' } };
  const addArgsB = { name: 'add_event', turnId, args: { title: 'Add B' } };
  const addResultA = { event: { id: 'tg-op-unique', ...editA, version: 1 } };
  const addResultB = { event: { id: 'tg-op-unique', ...editB, version: 1 } };
  assert.deepEqual(
    await store.commitOperation(
      { id: 'op-unique', ...addArgsA },
      {
        mutation: store.insertActivityForGuideStatement('tg-op-unique', editA, 1),
        result: addResultA,
      },
    ),
    addResultA,
  );
  await assert.rejects(
    store.commitOperation(
      { id: 'op-unique', ...addArgsB },
      {
        mutation: store.insertActivityForGuideStatement('tg-op-unique', editB, 1),
        result: addResultB,
      },
    ),
    { status: 409 },
  );
  assert.deepEqual(
    await store.commitOperation(
      { id: 'op-unique', ...addArgsA },
      {
        mutation: store.insertActivityForGuideStatement('tg-op-unique', editA, 1),
        result: addResultA,
      },
    ),
    addResultA,
  );
}

async function testCommittedRoutingRecovery(): Promise<void> {
  const userId = '201';
  const bot = await seedScoringUser(userId);
  let routeCalls = 0;
  let respondStep = 0;
  const crashingAi: Ai = {
    route: async () => {
      routeCalls++;
      return { inScope: true, threadId: null, language: 'English' };
    },
    respond: async () => {
      respondStep++;
      if (respondStep === 1) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'write-1',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Committed Walk')),
            },
          ],
        };
      }
      throw new Error('Crash after tool write');
    },
    summarize: async () => 'Summary',
  };
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${501}`,
      chatId: 201,
      text: 'I went for a walk',
      bot,
      ai: crashingAi,
      send: async () => {},
    }),
    /Crash after tool write/,
  );

  const row = sqlRow(sqlite.prepare('SELECT * FROM bot_turns WHERE id=?').get('telegram-501'));
  assert.equal(row.thread_id, 'telegram-501');
  const persistedRouting = JSON.parse(String(row.routing)) as {
    inScope?: boolean;
    threadId?: string | null;
    language?: string;
  };
  assert.equal(persistedRouting.inScope, true);
  assert.equal(persistedRouting.threadId, 'telegram-501');
  assert.equal(persistedRouting.language, 'English');

  // Recovery must reuse committed routing without calling ai.route() or wiping checkpointed state.
  let delivered = '';
  const recoveryAi: Ai = {
    route: async () => {
      routeCalls++;
      return { inScope: false, threadId: null, language: 'English' };
    },
    respond: async (options) => {
      const input = z.array(modelItem).parse(options.input);
      assert.ok(
        input.some((item) => item.type === 'function_call_output' && item.call_id === 'write-1'),
      );
      return {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Recorded Committed Walk (+5).' }],
          },
        ],
      };
    },
    summarize: async () => 'Recorded Committed Walk.',
  };
  const recovery = await processScoringMessage({
    turnId: `telegram-${501}`,
    chatId: 201,
    text: 'I went for a walk',
    bot,
    ai: recoveryAi,
    send: async (reply) => {
      delivered = reply;
    },
  });
  assert.equal(routeCalls, 1);
  assert.match(delivered, /Recorded Committed Walk \(\+5\)/);
  assert.doesNotMatch(delivered, /https?:/);
  assert.ok(recovery.links.some((url) => url.endsWith('/day/2026-12-08/review')));
  assert.equal(
    sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(userId).length,
    1,
    'Recovery does not duplicate committed writes',
  );
}

async function testLegacyCommittedRoutingRecovery(): Promise<void> {
  const { bot, profile } = await createTestBotService(env, '201');
  const userId = profile.id;
  sqlite
    .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
    .run('telegram-502', '201', 'English', userId);
  sqlite
    .prepare(
      `INSERT INTO bot_turns(channel,id,chat_id,user_id,user_text,state,thread_id,routing) VALUES('telegram',?,?,?,?,?,?,?)`,
    )
    .run(
      'telegram-502',
      '201',
      userId,
      'Legacy turn',
      JSON.stringify([{ role: 'user', content: 'Legacy turn' }]),
      'telegram-502',
      JSON.stringify({ language: 'English' }),
    );
  let legacyReply = '';
  await processScoringMessage({
    turnId: `telegram-${502}`,
    chatId: 201,
    text: 'Legacy turn',
    bot,
    ai: {
      route: async () => {
        throw new Error('Must not rerun router for committed thread');
      },
      respond: async () => ({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Recovered legacy thread.' }],
          },
        ],
      }),
      summarize: async () => 'Recovered legacy thread.',
    },
    send: async (reply) => {
      legacyReply = reply;
    },
  });
  assert.equal(legacyReply, 'Recovered legacy thread.');
}

async function testMalformedJsonSelfCorrection(): Promise<void> {
  const userId = '202';
  const bot = await seedScoringUser(userId);
  let malformedStep = 0;
  let malformedReply = '';
  await processScoringMessage({
    turnId: `telegram-${601}`,
    chatId: 202,
    text: 'Check my scoring guide',
    bot,
    ai: {
      route: async () => ({ inScope: true, threadId: null, language: 'English' }),
      respond: async (options) => {
        malformedStep++;
        if (malformedStep === 1) {
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'bad-json',
                name: 'read_rubric',
                arguments: '{"broken',
              },
            ],
          };
        }
        const input = z.array(modelItem).parse(options.input);
        if (malformedStep === 2) {
          const errorOutput = input.find(
            (item) => item.type === 'function_call_output' && item.call_id === 'bad-json',
          );
          assert.ok(errorOutput?.output);
          const decoded = JSON.parse(errorOutput.output) as { status?: number; error?: string };
          assert.equal(decoded.status, 400);
          assert.equal(typeof decoded.error, 'string');
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'fixed-json',
                name: 'read_rubric',
                arguments: '{}',
              },
            ],
          };
        }
        const okOutput = input.find(
          (item) => item.type === 'function_call_output' && item.call_id === 'fixed-json',
        );
        assert.ok(okOutput?.output);
        const guideResult = JSON.parse(okOutput.output) as { version?: number; error?: string };
        assert.equal(guideResult.version, 1);
        assert.equal(guideResult.error, undefined);
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Self-corrected after malformed JSON.' }],
            },
          ],
        };
      },
      summarize: async () => 'Checked scoring guide.',
    },
    send: async (reply) => {
      malformedReply = reply;
    },
  });
  assert.equal(malformedStep, 3);
  assert.equal(malformedReply, 'Self-corrected after malformed JSON.');
}

async function testTransient5xxPreCommitRetry(): Promise<void> {
  const userId = '202';
  const baseBot = await seedScoringUser(userId);
  let failOnce = true;
  const flakyBot: BotService = {
    ...baseBot,
    async runTool(call) {
      if (failOnce) {
        failOnce = false;
        throw Object.assign(new Error('D1 temporarily unavailable'), { status: 503 });
      }
      return baseBot.runTool(call);
    },
  };
  let retryStep = 0;
  let routeCalls = 0;
  const retryAi: Ai = {
    route: async () => {
      routeCalls++;
      return { inScope: true, threadId: null, language: 'English' };
    },
    respond: async (options) => {
      retryStep++;
      if (retryStep === 1) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'retry-add',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Retried Walk')),
            },
          ],
        };
      }
      const input = z.array(modelItem).parse(options.input);
      const toolOut = input.find(
        (item) => item.type === 'function_call_output' && item.call_id === 'retry-add',
      );
      assert.ok(toolOut?.output);
      const parsed = JSON.parse(toolOut.output) as { event?: { title?: string }; error?: string };
      assert.equal(parsed.error, undefined);
      assert.equal(parsed.event?.title, 'Retried Walk');
      return {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Saved Retried Walk (+5).' }],
          },
        ],
      };
    },
    summarize: async () => 'Saved Retried Walk.',
  };

  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${602}`,
      chatId: 202,
      text: 'Log my walk',
      bot: flakyBot,
      ai: retryAi,
      send: async () => {},
    }),
    { status: 503 },
  );
  const checkpoint = sqlRow(
    sqlite.prepare('SELECT state FROM bot_turns WHERE id=?').get('telegram-602'),
  );
  const savedState = z.array(modelItem).parse(JSON.parse(String(checkpoint.state)));
  assert.ok(
    savedState.some((item) => item.type === 'function_call' && item.call_id === 'retry-add'),
  );
  assert.ok(!savedState.some((item) => item.type === 'function_call_output'));

  let retryReply = '';
  await processScoringMessage({
    turnId: `telegram-${602}`,
    chatId: 202,
    text: 'Log my walk',
    bot: flakyBot,
    ai: retryAi,
    send: async (reply) => {
      retryReply = reply;
    },
  });
  assert.equal(routeCalls, 1);
  assert.match(retryReply, /Saved Retried Walk \(\+5\)/);
  assert.equal(sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(userId).length, 1);
}

async function testTransient5xxPostCommitIdempotency(): Promise<void> {
  const userId = '202';
  const baseBot = await seedScoringUser(userId);
  let dropOnce = true;
  const droppingBot: BotService = {
    ...baseBot,
    async runTool(call) {
      if (dropOnce) {
        dropOnce = false;
        await baseBot.runTool(call);
        throw Object.assign(new Error('Gateway timeout after commit'), { status: 503 });
      }
      return baseBot.runTool(call);
    },
  };
  let dropStep = 0;
  let dropReply = '';
  const dropAi: Ai = {
    route: async () => ({ inScope: true, threadId: null, language: 'English' }),
    respond: async () => {
      dropStep++;
      if (dropStep === 1) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'idempotent-add',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Idempotent Walk')),
            },
          ],
        };
      }
      return {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Saved Idempotent Walk (+5).' }],
          },
        ],
      };
    },
    summarize: async () => 'Saved Idempotent Walk.',
  };

  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${603}`,
      chatId: 202,
      text: 'Log second walk',
      bot: droppingBot,
      ai: dropAi,
      send: async () => {},
    }),
    { status: 503 },
  );
  await processScoringMessage({
    turnId: `telegram-${603}`,
    chatId: 202,
    text: 'Log second walk',
    bot: droppingBot,
    ai: dropAi,
    send: async (reply) => {
      dropReply = reply;
    },
  });
  assert.match(dropReply, /Saved Idempotent Walk \(\+5\)/);
  assert.equal(
    sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(userId).length,
    1,
    'Post-commit 503 retry replays receipt without duplicating event',
  );
}

describe('bot concurrency, receipt idempotency, lease guards, and budget limits', () => {
  test(
    'enforces receipt conflict 409s on concurrent commitOperation races',
    testCommitOperationRaces,
  );
  test(
    'recovers committed routing state across retries without duplicating turns',
    testCommittedRoutingRecovery,
  );
  test('recovers legacy committed routing rows cleanly', testLegacyCommittedRoutingRecovery);
  test(
    'allows model self-correction after malformed JSON tool arguments',
    testMalformedJsonSelfCorrection,
  );
  test(
    'retries transient 5xx failures cleanly before operation commit',
    testTransient5xxPreCommitRetry,
  );
  test(
    'preserves idempotency on transient 5xx failures after operation commit',
    testTransient5xxPostCommitIdempotency,
  );
});
