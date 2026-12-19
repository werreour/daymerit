import { toolGuide, toolEvent } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { catalogs } from '../../src/client/i18n/register.js';
import { validateActivity } from '../../src/server/core/calendar-input.js';
import { BotStore } from '../../src/server/models/bot.js';
import { advertisedBotTools } from '../../src/server/use-cases/bot/tool-definitions.js';
import { systemPrompt } from '../../src/server/use-cases/bot/xai.js';
import { guideHasContent } from '../../src/shared/rubric.js';
import { createTestBotService, fixture } from '../support.js';

for (const language of ['ru', 'ja', 'zh'] as const) {
  test(`persists a ${language} scoring guide and ${language} activity records`, async () => {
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
      const updated = toolGuide.parse(
        await bot.runTool({
          turnId: 'native-guide-turn',
          callId: 'native-guide-call',
          name: 'update_rubric',
          args: { document, version: opened.rubric.version },
        }),
      );
      const stored = await new BotStore(env, profile.id).readGuide();
      assert.deepEqual(stored.rules, document.rules);
      assert.equal(stored.notes, document.notes);
      assert.equal(guideHasContent(stored), true);

      const validated = validateActivity({
        date: '2026-12-09',
        time: '10:00',
        title: text,
        points: 4,
        context: text,
        description: text,
      });
      assert.equal(validated.title, text);

      const added = toolEvent.parse(
        await bot.runTool({
          turnId: 'native-guide-turn',
          callId: 'native-event-call',
          name: 'add_event',
          args: {
            title: text,
            date: '2026-12-09',
            time: '10:00',
            context: text,
            description: text,
            ruleId: 'reading',
            rubricVersion: updated.version,
            quantity: 1,
            unitPoints: 4,
            scoreReason: text,
          },
        }),
      );
      assert.equal(added.event.title, text);
      assert.equal(added.event.points, 4);
      assert.equal('context' in added.event, false);
      const activity = await new BotStore(env, profile.id).calendar.readActivity(added.event.id);
      assert.match(activity?.context ?? '', new RegExp(text));
    } finally {
      sqlite.close();
    }
  });
}

test('bot systemPrompt and tools follow existing or preferred language unless instructed multilingual', () => {
  const emptyPrompt = systemPrompt(
    'English',
    { notes: '', rules: [], version: 1 },
    null,
    'UTC',
    new Date(),
    { language: 'ru' },
  );
  assert.match(emptyPrompt, /preferred language: ru/);
  assert.match(emptyPrompt, /multilingual/i);
  assert.match(emptyPrompt, /likely to recur/);
  assert.match(emptyPrompt, /Wait for the owner’s choice/);
  assert.match(emptyPrompt, /Never turn a one-time score into a rule/);
  assert.doesNotMatch(emptyPrompt, /MUST be English|English scoreReason|recorded English title/i);

  const existingPrompt = systemPrompt(
    'English',
    {
      notes: 'Личные правила',
      rules: [
        {
          id: 'walk',
          title: 'Прогулка',
          unit: 'раз',
          criteria: 'Обычная прогулка',
          points: 2,
        },
      ],
      version: 2,
    },
    null,
    'UTC',
    new Date(),
    { language: 'ja' },
  );
  assert.match(existingPrompt, /Preserve the existing scoring guide language/);
  assert.match(existingPrompt, /existing language of the scoring guide and existing events/);
  assert.match(existingPrompt, /multilingual/i);
  assert.match(existingPrompt, /preserve its existing language unless the owner asks to change it/);
  assert.doesNotMatch(
    existingPrompt,
    /MUST be English|English scoreReason|recorded English title/i,
  );
  assert.equal(existingPrompt.includes('preferred language: ja'), false);

  const byName = new Map(advertisedBotTools.map((tool) => [tool.name, tool.description]));
  const updateRubric = byName.get('update_rubric') ?? '';
  const addEvent = byName.get('add_event') ?? '';
  const editEvent = byName.get('edit_event') ?? '';

  assert.match(updateRubric, /existing guide language/i);
  assert.match(updateRubric, /preferred language/i);
  assert.match(updateRubric, /multilingual/i);

  assert.match(addEvent, /existing language of the scoring guide and existing events/i);
  assert.match(addEvent, /preferred language/i);
  assert.match(addEvent, /multilingual/i);
  assert.doesNotMatch(addEvent, /English/i);

  assert.match(editEvent, /existing language/i);
  assert.match(editEvent, /multilingual/i);
  assert.doesNotMatch(editEvent, /English/i);
});

test('guide and memory keep literal Markdown, quotes and template expressions', () => {
  const notes = '**R&D** <10 "points" {{language}}';
  const memory = 'Asked about {{> help}} & **yesterday**';
  const prompt = systemPrompt('English', { notes, rules: [], version: 1 }, memory, 'UTC');
  assert.ok(prompt.includes(notes));
  assert.ok(prompt.includes(memory));
});
