import assert from 'node:assert/strict';
import { test } from 'vitest';
import { z } from 'zod';
import type { Ai } from '../../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../../src/server/integrations/xai/responses.js';
import {
  BotExecutionLimitError,
  processScoringMessage,
} from '../../src/server/use-cases/bot/scoring-agent.js';

import { sqlRow } from '../support.js';
import { sqlite, seedScoringUser, makeWalkArgs } from './scoring-fixture.js';
test('persists the step limit across retries', async () => {
  const userId = '952';
  const bot = await seedScoringUser(userId);
  // 1. Durable step budget persists across retries (5 rounds before crash + 3 rounds on retry = 8 total, not 13).
  let totalRespondCalls = 0;
  let crashedOnce = false;
  const loopingAi: Ai = {
    route: async () => ({ inScope: true, threadId: null, language: 'English' }),
    respond: async () => {
      totalRespondCalls++;
      if (totalRespondCalls === 6 && !crashedOnce) {
        crashedOnce = true;
        throw Object.assign(new Error('Transient upstream blip'), { status: 503 });
      }
      return {
        output: [
          {
            type: 'function_call',
            call_id: `loop-${totalRespondCalls}`,
            name: 'read_rubric',
            arguments: '{}',
          },
        ],
      };
    },
    summarize: async () => 'Summary',
  };
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${9520}`,
      chatId: 952,
      text: 'Keep checking rubric',
      bot,
      ai: loopingAi,
      send: async () => {},
    }),
    /Transient upstream blip/,
  );
  assert.equal(totalRespondCalls, 6);
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${9520}`,
      chatId: 952,
      text: 'Keep checking rubric',
      bot,
      ai: loopingAi,
      send: async () => {},
    }),
    (err) => err instanceof BotExecutionLimitError,
  );
  // 5 successful tool rounds before crash + 1 crashed call + 3 calls on retry (rounds 5->6, 6->7, 7->exhausted) = 9 respond invocations total, only 8 completed/final model rounds.
  assert.equal(totalRespondCalls, 9);
});
test('recovers duplicate IDs across steps', async () => {
  const userId = '952';
  const bot = await seedScoringUser(userId);
  // 2. Duplicate call_id across steps is rejected before saving: no unanswered call, no repeated mutation, clean retry recovery.
  let dupStep = 0;
  let dupReply = '';
  const dupAi: Ai = {
    route: async () => ({ inScope: true, threadId: null, language: 'English' }),
    respond: async (options) => {
      dupStep++;
      if (dupStep === 1) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'dup-call',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Unique Walk')),
            },
          ],
        };
      }
      if (dupStep === 2) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'dup-call',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Duplicate Walk')),
            },
          ],
        };
      }
      const items = z.array(modelItem).parse(options.input);
      const calls = items.filter((item) => item.type === 'function_call');
      const outputs = items.filter((item) => item.type === 'function_call_output');
      assert.equal(calls.length, 1);
      assert.equal(outputs.length, 1);
      return {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Saved Unique Walk (+5).' }],
          },
        ],
      };
    },
    summarize: async () => 'Saved Unique Walk.',
  };
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${9521}`,
      chatId: 952,
      text: 'Log unique walk',
      bot,
      ai: dupAi,
      send: async () => {},
    }),
    /duplicate tool call ID/i,
  );
  const dupTurn = sqlRow(
    sqlite.prepare('SELECT state FROM bot_turns WHERE id=?').get('telegram-9521'),
  );
  const dupState = z.array(modelItem).parse(JSON.parse(String(dupTurn.state)));
  assert.equal(dupState.filter((item) => item.type === 'function_call').length, 1);
  assert.equal(dupState.filter((item) => item.type === 'function_call_output').length, 1);
  await processScoringMessage({
    turnId: `telegram-${9521}`,
    chatId: 952,
    text: 'Log unique walk',
    bot,
    ai: dupAi,
    send: async (reply) => {
      dupReply = reply;
    },
  });
  assert.match(dupReply, /Saved Unique Walk \(\+5\)/);
  assert.equal(sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(userId).length, 1);
});
test('rejects duplicate IDs in one response', async () => {
  const userId = '952';
  const bot = await seedScoringUser(userId);
  // Duplicate call_id within one model response rejects before saving or running any tool.
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${9522}`,
      chatId: 952,
      text: 'Double same call',
      bot,
      ai: {
        route: async () => ({ inScope: true, threadId: null, language: 'English' }),
        respond: async () => ({
          output: [
            {
              type: 'function_call',
              call_id: 'same-id',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Should Not Run 1')),
            },
            {
              type: 'function_call',
              call_id: 'same-id',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Should Not Run 2')),
            },
          ],
        }),
        summarize: async () => '',
      },
      send: async () => {},
    }),
    /duplicate tool call ID/i,
  );
  assert.equal(sqlite.prepare('SELECT id FROM events WHERE user_id=?').all(userId).length, 0);
});
test('recovers all reply items without rerunning the model', async () => {
  const userId = '952';
  const bot = await seedScoringUser(userId);
  // 3. Multi-item assistant reply with trailing reasoning item recovers completely without re-calling ai.respond.
  sqlite
    .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
    .run('telegram-9523', '952', 'English', userId);
  sqlite
    .prepare(
      `INSERT INTO bot_turns(channel,id,chat_id,user_id,user_text,state,thread_id,routing) VALUES('telegram',?,?,?,?,?,?,?)`,
    )
    .run(
      'telegram-9523',
      '952',
      userId,
      'Multi-item reply recovery',
      JSON.stringify([
        { role: 'user', content: 'Multi-item reply recovery' },
        { type: 'function_call', call_id: 'm-1', name: 'add_event', arguments: '{}' },
        {
          type: 'function_call_output',
          call_id: 'm-1',
          output: JSON.stringify({ event: { id: 'ev-m', date: '2026-12-08', points: 5 } }),
        },
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'First paragraph.' }],
        },
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Second paragraph.' }],
        },
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'internal' }] },
      ]),
      'telegram-9523',
      JSON.stringify({ inScope: true, threadId: 'telegram-9523', language: 'English' }),
    );
  let recoveredMulti = '';
  const multiResult = await processScoringMessage({
    turnId: `telegram-${9523}`,
    chatId: 952,
    text: 'Multi-item reply recovery',
    bot,
    ai: {
      route: async () => {
        throw Error('Must not reroute');
      },
      respond: async () => {
        throw Error('Must not re-call ai.respond on checkpointed multi-item reply');
      },
      summarize: async () => 'Recovered multi-item reply.',
    },
    send: async (reply) => {
      recoveredMulti = reply;
    },
  });
  assert.match(recoveredMulti, /First paragraph\.\nSecond paragraph\./);
  assert.doesNotMatch(recoveredMulti, /https?:/);
  assert.ok(multiResult.links.some((url) => url.endsWith('/day/2026-12-08/review')));
});
