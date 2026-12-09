import assert from 'node:assert/strict';
import { test } from 'vitest';
import { catalogs } from '../src/client/i18n/register.js';
import { validateActivity } from '../src/server/core/calendar-input.js';
import { BotStore } from '../src/server/models/bot.js';
import { guideHasContent } from '../src/shared/rubric.js';
import { createTestBotService, fixture } from './support.js';

for (const language of ['ru', 'ja', 'zh'] as const) {
  test(`persists a ${language} scoring guide while requiring English activity records`, async () => {
    const { env, sqlite } = fixture();
    try {
      const { bot, profile } = await createTestBotService(env, '923456789', language);
      const opened = await bot.openTurn({
        id: 'native-guide-turn',
        chatId: 'native-chat',
        text: 'Set my guide',
      });
      const text = catalogs[language]['Point target']!;
      const document = {
        notes: `## ${text}`,
        rules: [
          { id: 'reading', title: text, unit: text, criteria: text, points: { min: 1, max: 10 } },
        ],
      };
      await bot.runTool({
        turnId: 'native-guide-turn',
        callId: 'native-guide-call',
        name: 'update_rubric',
        args: { document, version: opened.rubric.version },
      });
      const stored = await new BotStore(env, profile.id).readGuide();
      assert.deepEqual(stored.rules, document.rules);
      assert.equal(stored.notes, document.notes);
      assert.equal(guideHasContent(stored), true);
      assert.throws(
        () =>
          validateActivity({
            date: '2026-12-09',
            time: '10:00',
            title: text,
            points: 2,
            context: '',
            description: '',
          }),
        /English/,
      );
    } finally {
      sqlite.close();
    }
  });
}
