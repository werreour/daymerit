import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { z } from 'zod';
import { hash } from '../../src/server/core/crypto.js';
import type { Ai } from '../../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../../src/server/integrations/xai/responses.js';
import { createXai, processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import {
  buildSummarizeInput,
  compactTurnState,
  MAX_FIND_EVENTS_OUTPUT_BYTES,
  MAX_MODEL_OUTPUT_BYTES,
  MAX_SUMMARIZE_INPUT_BYTES,
  MAX_TURN_STATE_BYTES,
  utf8Bytes,
} from '../../src/server/use-cases/bot/state-budget.js';
import { botToolCallSchema } from '../../src/server/use-cases/bot/tool-definitions.js';
import { MAX_AI_RESPONSE_BYTES } from '../../src/server/integrations/xai/responses.js';
import { parse } from '../../src/shared/schemas.js';

import { sqlRow } from '../support.js';
import { sqlite, seedScoringUser, makeWalkArgs } from './scoring-fixture.js';
async function testBotResourceBoundsAndSummarizeCaps(): Promise<void> {
  const userId = '950';
  const bot = await seedScoringUser(userId);
  const largeRules = Array.from({ length: 40 }, (_, index) => ({
    id: index === 0 ? 'walk' : `rule-${index}`,
    title: `Rule ${index}`,
    unit: 'session',
    criteria: `Detailed criteria ${index} ${'a'.repeat(800)}`,
    points: 5,
  }));
  const largeDoc = { notes: `Guide notes ${'n'.repeat(8000)}`, rules: largeRules };
  sqlite
    .prepare('UPDATE user_rubrics SET document=?,version=1 WHERE user_id=?')
    .run(JSON.stringify(largeDoc), userId);

  for (let index = 0; index < 20; index++) {
    const day = String(index + 1).padStart(2, '0');
    sqlite
      .prepare(
        'INSERT INTO events(id,date,time,title,points,context,description,version,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
      )
      .run(
        `bulky-evt-${index}`,
        `2026-11-${day}`,
        '09:00',
        `Bulky event ${index}`,
        5,
        `ctx-${index}-${'c'.repeat(6000)}`,
        `desc-${index}-${'d'.repeat(6000)}`,
        1,
        userId,
      );
  }

  // Bot read_rubric omits duplicate markdown while keeping the canonical rubric document.
  await bot.openTurn({ id: 'rubric-check-turn', chatId: '950', text: 'Check guide' });
  const rubricResult = (await bot.runTool(
    parse(botToolCallSchema, {
      turnId: 'rubric-check-turn',
      callId: 'rubric-1',
      name: 'read_rubric',
      args: {},
    }),
  )) as Record<string, unknown>;
  assert.equal(rubricResult.version, 1);
  assert.equal('markdown' in rubricResult, false);
  assert.ok(Array.isArray(rubricResult.rules));

  // Multi-step turn with read_rubric + repeated bulky find_events + add_event keeps state & summarize bounded.
  const seenRespondInputBytes: number[] = [];
  let summarizeInput = '';
  let step = 0;
  const xai = createXai({
    key: 'test-key',
    fetcher: async (_url, init) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        instructions?: string;
        input?: unknown;
      };
      if (body.instructions?.includes('scope and conversation router')) {
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({ inScope: true, threadId: null, language: 'English' }),
                },
              ],
            },
          ],
        });
      }
      if (body.instructions?.includes('factual English summary')) {
        summarizeInput = typeof body.input === 'string' ? body.input : '';
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Added Bounded Walk on 2026-12-08.' }],
            },
          ],
        });
      }
      step++;
      seenRespondInputBytes.push(utf8Bytes(JSON.stringify(body.input)));
      if (step === 1) {
        return Response.json({
          status: 'completed',
          output: [
            { type: 'function_call', call_id: 'rb-1', name: 'read_rubric', arguments: '{}' },
          ],
        });
      }
      if (step === 2 || step === 3) {
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'function_call',
              call_id: `find-${step}`,
              name: 'find_events',
              arguments: JSON.stringify({
                from: '2026-11-01',
                to: '2026-11-30',
                query: null,
                cursor: null,
                snapshot: null,
              }),
            },
          ],
        });
      }
      if (step === 4) {
        const items = z.array(modelItem).parse(body.input);
        const latestFind = items.find(
          (item) => item.type === 'function_call_output' && item.call_id === 'find-3',
        );
        assert.ok(latestFind?.output);
        assert.ok(utf8Bytes(latestFind.output) <= MAX_FIND_EVENTS_OUTPUT_BYTES);
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'function_call',
              call_id: 'add-bounded',
              name: 'add_event',
              arguments: JSON.stringify(makeWalkArgs('Bounded Walk')),
            },
          ],
        });
      }
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Recorded Bounded Walk (+5).' }],
          },
        ],
      });
    },
  });

  let delivered = '';
  const boundedResult = await processScoringMessage({
    turnId: `telegram-${9501}`,
    chatId: 950,
    text: 'Check my events and log a walk',
    bot,
    ai: xai,
    send: async (reply) => {
      delivered = reply;
    },
  });
  assert.match(delivered, /Recorded Bounded Walk \(\+5\)/);
  assert.doesNotMatch(delivered, /https?:/);
  assert.ok(boundedResult.links.some((url) => url.endsWith('/day/2026-12-08/review')));
  assert.ok(seenRespondInputBytes.length >= 5);
  for (const bytes of seenRespondInputBytes) {
    assert.ok(bytes <= MAX_TURN_STATE_BYTES, `Retransmitted state exceeded cap: ${bytes}`);
  }
  const persistedTurn = sqlRow(
    sqlite
      .prepare('SELECT state,delivered,memory_saved FROM bot_turns WHERE id=?')
      .get('telegram-9501'),
  );
  assert.ok(utf8Bytes(String(persistedTurn.state)) <= MAX_TURN_STATE_BYTES);
  const persistedState = z.array(modelItem).parse(JSON.parse(String(persistedTurn.state)));
  const mutationOutput = persistedState.find(
    (item) => item.type === 'function_call_output' && item.call_id === 'add-bounded',
  );
  assert.ok(mutationOutput?.output);
  const decodedMutation = JSON.parse(mutationOutput.output) as { event?: { title?: string } };
  assert.equal(decodedMutation.event?.title, 'Bounded Walk');
  const receiptId = await hash('telegram-9501:add-bounded');
  assert.ok(sqlite.prepare('SELECT id FROM bot_operations WHERE id=?').get(receiptId));

  assert.ok(summarizeInput.length > 0);
  assert.ok(utf8Bytes(summarizeInput) <= MAX_SUMMARIZE_INPUT_BYTES);
  assert.match(summarizeInput, /Bounded Walk/);
  assert.match(summarizeInput, /2026-12-08/);

  // Multibyte UTF-8 model output exceeding MAX_MODEL_OUTPUT_BYTES is rejected even when UTF-16 length < 60_000.
  const cjkText = '漢'.repeat(Math.ceil(MAX_MODEL_OUTPUT_BYTES / 3) + 50);
  assert.ok(cjkText.length < MAX_MODEL_OUTPUT_BYTES);
  assert.ok(utf8Bytes(cjkText) > MAX_MODEL_OUTPUT_BYTES);
  await assert.rejects(
    processScoringMessage({
      turnId: `telegram-${9502}`,
      chatId: 950,
      text: 'Test multibyte output limit',
      bot,
      ai: {
        route: async () => ({ inScope: true, threadId: null, language: 'Japanese' }),
        respond: async () => ({
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: cjkText }],
            },
          ],
        }),
        summarize: async () => '',
      },
      send: async () => {},
    }),
    /Model output is too large/,
  );

  // buildSummarizeInput strictly enforces UTF-8 byte cap on multibyte emoji/escaped input without lone surrogates.
  const emojiHeavy = buildSummarizeInput(
    `Prev ${'😀"\\'.repeat(4000)}`,
    [{ role: 'user', content: `Msg ${'日'.repeat(5000)}` }],
    `Reply ${'🚀'.repeat(4000)}`,
    2000,
  );
  assert.ok(utf8Bytes(emojiHeavy) <= 2000);
  assert.equal(Buffer.from(emojiHeavy, 'utf8').toString('utf8'), emojiHeavy);
  JSON.parse(emojiHeavy);
}

async function testTruthfulBudgetFailurePreservesChangesAndPendingRecovery(): Promise<void> {
  const userId = '951';
  const bot = await seedScoringUser(userId);
  for (const id of ['huge-mut-1', 'huge-mut-2']) {
    sqlite
      .prepare(
        'INSERT INTO events(id,date,time,title,points,context,description,version,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        '2026-12-08',
        '10:00',
        `Original ${id}`,
        5,
        'x'.repeat(45_000),
        'y'.repeat(45_000),
        1,
        userId,
      );
  }
  let step = 0;
  const ai: Ai = {
    route: async () => ({ inScope: true, threadId: null, language: 'English' }),
    respond: async () => {
      step++;
      if (step === 3) {
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Saved both.' }],
            },
          ],
        };
      }
      if (step === 1) {
        return {
          output: [
            {
              type: 'function_call',
              call_id: 'mut-1',
              name: 'edit_event',
              arguments: JSON.stringify({
                id: 'huge-mut-1',
                version: 1,
                changes: { points: 8 },
              }),
            },
          ],
        };
      }
      return {
        output: [
          {
            type: 'function_call',
            call_id: 'mut-2',
            name: 'edit_event',
            arguments: JSON.stringify({
              id: 'huge-mut-2',
              version: 1,
              changes: { points: 9 },
            }),
          },
        ],
      };
    },
    summarize: async () => 'Summary',
  };

  await processScoringMessage({
    turnId: `telegram-${9510}`,
    chatId: 951,
    text: 'Update both huge events',
    bot,
    ai,
    send: async (text) => {
      assert.match(text, /Saved both/);
    },
  });
  // Both committed edits and durable idempotency receipts are intact; the compact result fits without dropping either edit.
  assert.equal(
    sqlRow(sqlite.prepare('SELECT points,version FROM events WHERE id=?').get('huge-mut-1')).points,
    8,
  );
  assert.equal(
    sqlRow(sqlite.prepare('SELECT points,version FROM events WHERE id=?').get('huge-mut-2')).points,
    9,
  );
  assert.ok(
    sqlite
      .prepare('SELECT id FROM bot_operations WHERE id=?')
      .get(await hash('telegram-9510:mut-1')),
  );
  assert.ok(
    sqlite
      .prepare('SELECT id FROM bot_operations WHERE id=?')
      .get(await hash('telegram-9510:mut-2')),
  );
  const completedTurn = sqlRow(
    sqlite.prepare('SELECT state,reply FROM bot_turns WHERE id=?').get('telegram-9510'),
  );
  assert.match(String(completedTurn.reply), /Saved both/);
  const persisted = z.array(modelItem).parse(JSON.parse(String(completedTurn.state)));
  assert.ok(
    persisted.some((item) => item.type === 'function_call_output' && item.call_id === 'mut-1'),
  );
  assert.ok(persisted.some((item) => item.type === 'function_call' && item.call_id === 'mut-2'));

  // Retry returns the checkpoint without another write.
  await processScoringMessage({
    turnId: `telegram-${9510}`,
    chatId: 951,
    text: 'Update both huge events',
    bot,
    ai,
    send: async () => {},
  });
  assert.equal(step, 3);
  assert.equal(
    sqlRow(sqlite.prepare('SELECT version FROM events WHERE id=?').get('huge-mut-2')).version,
    2,
  );

  // compactTurnState compacts old read outputs & history while preserving pending calls and successful mutations.
  const compacted = compactTurnState(
    [
      { role: 'user', content: 'old-u '.repeat(500) },
      { role: 'assistant', content: 'old-a '.repeat(500) },
      { role: 'user', content: 'current user message' },
      { type: 'function_call', call_id: 'r1', name: 'read_rubric', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'r1',
        output: JSON.stringify({ version: 2, notes: 'z'.repeat(10_000), rules: [] }),
      },
      { type: 'function_call', call_id: 'm1', name: 'add_event', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'm1',
        output: JSON.stringify({ event: { id: 'ev-1', date: '2026-12-08', points: 5 } }),
      },
      { type: 'function_call', call_id: 'p1', name: 'add_event', arguments: '{"pending":true}' },
    ],
    { targetBytes: 2000, maxBytes: 4000 },
  );
  assert.ok(utf8Bytes(JSON.stringify(compacted)) <= 4000);
  assert.ok(compacted.some((item) => item.type === 'function_call' && item.call_id === 'p1'));
  const keptMutation = compacted.find(
    (item) => item.type === 'function_call_output' && item.call_id === 'm1',
  );
  assert.equal(
    keptMutation?.output,
    JSON.stringify({ event: { id: 'ev-1', date: '2026-12-08', points: 5 } }),
  );
}

async function testXaiResponseBodyCancellationAndCap(): Promise<void> {
  // 1. Non-OK response body is cancelled before throwing.
  let nonOkCancelled = false;
  const nonOkStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('upstream error body'));
    },
    cancel() {
      nonOkCancelled = true;
    },
  });
  const nonOkXai = createXai({
    key: 'test-key',
    fetcher: async () => new Response(nonOkStream, { status: 502 }),
  });
  await assert.rejects(nonOkXai.respond({ input: [] }), /AI request failed \(502\)/);
  assert.equal(nonOkCancelled, true, 'Non-OK AI response body must be cancelled');

  // 2. Oversized Content-Length response is rejected and cancelled immediately.
  let clCancelled = false;
  const clStream = new ReadableStream<Uint8Array>({
    cancel() {
      clCancelled = true;
    },
  });
  const clXai = createXai({
    key: 'test-key',
    fetcher: async () =>
      new Response(clStream, {
        status: 200,
        headers: { 'Content-Length': String(MAX_AI_RESPONSE_BYTES + 1) },
      }),
  });
  await assert.rejects(clXai.respond({ input: [] }), /AI response is too large/);
  assert.equal(clCancelled, true, 'Oversized Content-Length AI response must be cancelled');

  // 3. Oversized chunked stream (no Content-Length) is capped and cancelled mid-stream.
  let streamedCancelled = false;
  let pulledChunks = 0;
  const chunk = new Uint8Array(64_000).fill(97);
  const bigStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulledChunks++;
      controller.enqueue(chunk);
    },
    cancel() {
      streamedCancelled = true;
    },
  });
  const streamXai = createXai({
    key: 'test-key',
    fetcher: async () => new Response(bigStream, { status: 200 }),
  });
  await assert.rejects(streamXai.respond({ input: [] }), /AI response is too large/);
  assert.equal(streamedCancelled, true, 'Oversized streamed AI response must be cancelled');
  assert.ok(pulledChunks <= Math.ceil(MAX_AI_RESPONSE_BYTES / chunk.byteLength) + 2);
}

describe('bot concurrency, receipt idempotency, lease guards, and budget limits', () => {
  test(
    'enforces UTF-8 bot resource bounds and summarize input caps',
    testBotResourceBoundsAndSummarizeCaps,
  );
  test(
    'preserves committed changes and pending recovery on truthful budget exhaustion',
    testTruthfulBudgetFailurePreservesChangesAndPendingRecovery,
  );
  test('cancels and caps oversized xAI response bodies', testXaiResponseBodyCancellationAndCap);
});
