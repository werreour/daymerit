import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { z } from 'zod';
import type { Ai } from '../../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../../src/server/integrations/xai/responses.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import { createTestBotService, fixture } from '../support.js';

describe('bot long conversation memory', () => {
  const { env: config, sqlite } = fixture();

  afterAll(() => {
    sqlite.close();
  });

  test('bounds recent context window while injecting thread summary memory on resumption', async () => {
    const { bot } = await createTestBotService(config, '123');
    const chatId = '-999987652';
    const prefix = `memory-${crypto.randomUUID()}`;
    const threadId = `${prefix}-0`;
    for (let index = 0; index < 20; index++) {
      const id = `${prefix}-${index}`;
      await bot.openTurn({ id, chatId, text: `Older message ${index}` });
      await bot.routeTurn({
        id,
        threadId: index ? threadId : null,
        language: 'English',
      });
      await bot.saveState({
        id,
        state: [],
        reply: `Older reply ${index}`,
        delivered: true,
      });
    }
    await bot.saveSummary({
      id: `${prefix}-19`,
      summary: 'The owner wants to revisit event ABC from the earliest part of this conversation.',
    });
    let calls = 0;
    const ai: Ai = {
      route: async ({ recent }) => {
        assert.equal(recent.length, 4);
        return { inScope: true, threadId, language: 'English' };
      },
      respond: async ({ instructions, input }) => {
        calls++;
        assert.match(String(instructions), /event ABC/);
        assert.equal(z.array(modelItem).parse(input).length, 17);
        assert.ok(!JSON.stringify(input).includes('Older message 0"'));
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'I remember event ABC.' }],
            },
          ],
        };
      },
      summarize: async () => 'The owner is still discussing event ABC.',
    };
    await processScoringMessage({
      turnId: `telegram-${Date.now()}`,
      chatId,
      text: 'What about that early event?',
      bot,
      ai,
      send: async (text) => assert.equal(text, 'I remember event ABC.'),
    });
    assert.equal(calls, 1);
  });

  test('supports a 14-day record-grounded reflection turn using find_events limit 200', async () => {
    const { bot, profile } = await createTestBotService(config, '789');
    const insertEvent = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, context, description, user_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < 35; i++) {
      const day = String((i % 14) + 1).padStart(2, '0');
      insertEvent.run(
        `refl-${i}`,
        `2026-12-${day}`,
        `08:${String(i % 60).padStart(2, '0')}`,
        `Deep work block ${i}`,
        5,
        'Focused morning session',
        'Completed milestone without distractions',
        profile.id,
      );
    }
    let step = 0;
    let delivered = '';
    const ai: Ai = {
      route: async () => ({ inScope: true, threadId: null, language: 'English' }),
      respond: async ({ input }) => {
        step++;
        if (step === 1) {
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'refl-find-1',
                name: 'find_events',
                arguments: JSON.stringify({
                  from: '2026-12-01',
                  to: '2026-12-14',
                  query: null,
                  limit: 200,
                  cursor: null,
                  snapshot: null,
                }),
              },
            ],
          };
        }
        const items = z.array(modelItem).parse(input);
        const toolOutput = items.find(
          (item) => item.type === 'function_call_output' && item.call_id === 'refl-find-1',
        );
        assert.ok(toolOutput?.output);
        const parsed = JSON.parse(toolOutput.output) as {
          events: unknown[];
          limit: number;
          partial: boolean;
        };
        assert.equal(parsed.limit, 200);
        assert.equal(parsed.events.length, 35);
        assert.equal(parsed.partial, false);
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: 'Over the last 14 days you logged 35 deep work blocks totaling +175 points.',
                },
              ],
            },
          ],
        };
      },
      summarize: async () => 'Reviewed 35 activities across 2026-12-01 to 2026-12-14.',
    };
    await processScoringMessage({
      turnId: `telegram-${98_765}`,
      chatId: 789,
      text: 'How did my last 14 days go?',
      bot,
      ai,
      send: async (text) => {
        delivered = text;
      },
    });
    assert.equal(step, 2);
    assert.match(delivered, /35 deep work blocks/);
  });
});
