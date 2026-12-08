import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { z } from 'zod';
import type { Ai } from '../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../src/server/use-cases/bot/ai-types.js';
import { processScoringMessage } from '../src/server/use-cases/bot/scoring-agent.js';
import { createTestBotService, fixture } from './support.js';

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
      update: { update_id: Date.now() },
      chatId,
      text: 'What about that early event?',
      bot,
      ai,
      send: async (text) => assert.equal(text, 'I remember event ABC.'),
    });
    assert.equal(calls, 1);
  });
});
