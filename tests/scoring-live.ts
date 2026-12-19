if (process.env.DAYMERIT_LIVE_TESTS !== 'true') {
  throw Error('Live checks require DAYMERIT_LIVE_TESTS=true and may call paid AI.');
}
// Optional live model check. Uses only an isolated in-memory database and direct services.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { publicOrigin } from '../src/shared/config.js';
import { BotStore } from '../src/server/models/bot.js';
import { acceptBotRegistration } from '../src/server/models/users.js';
import { createXai, processScoringMessage } from '../src/server/use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../src/server/use-cases/bot/service.js';
import { Calendar } from '../src/server/use-cases/calendar.js';
import { database } from './database.js';
import { createMemoryRateLimits } from './support.js';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}
if (!process.env.XAI_API_KEY) {
  throw Error('Missing local xAI key');
}

const { DB, sqlite } = database();
const env = {
  DB,
  ...createMemoryRateLimits().bindings,
  ASSETS: { fetch: () => new Response('assets') },
};
try {
  const profile = await acceptBotRegistration(env, '123');
  const bot = createDirectBotService(new BotStore(env, profile.id), profile);
  const calendar = new Calendar(env, profile.id);
  const getEvents = async () => (await calendar.listActivities({ limit: 50 })).events;
  assert.equal((await getEvents()).length, 0);
  const ai = createXai({
    key: process.env.XAI_API_KEY,
    model: process.env.XAI_MODEL || 'grok-4.7',
    routerModel: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
  });
  const publicUrl = publicOrigin(process.env.PUBLIC_URL);
  const chatId = '-999987650';
  let sequence = Date.now();
  async function turn(text: string) {
    const turnId = `telegram-${++sequence}`;
    const replies: string[] = [];
    await processScoringMessage({
      publicUrl,
      turnId,
      chatId,
      text,
      bot,
      ai,
      send: async (reply) => {
        replies.push(reply);
      },
    });
    assert.equal(replies.length, 1);
    console.log('Reply:', replies[0]);
    const snapshot = await bot.openTurn({ id: turnId, chatId, text });
    await processScoringMessage({
      publicUrl,
      turnId,
      chatId,
      text,
      bot,
      ai,
      send: async () => {
        throw Error('Delivered turn repeated');
      },
    });
    return { ...snapshot, sent: replies[0]! };
  }
  if (process.argv.includes('--range')) {
    const { version } = await calendar.getGuide();
    await calendar.saveGuide({
      version,
      document: {
        notes: 'Only record explicitly requested activities.',
        rules: [
          {
            id: 'walk',
            title: 'Walking',
            unit: 'walk',
            points: { min: 1, max: 10 },
            criteria:
              'Use 1 point for 10 minutes, 4 points for 30 minutes at moderate pace, and 10 points for 90 minutes of strenuous walking.',
          },
        ],
      },
    });
    const result = await turn(
      'I walked for 30 minutes at a moderate pace today. Please record it.',
    );
    const events = await getEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]!.points, 4);
    assert.match(events[0]!.context, /Scoring:/);
    assert.ok(result.sent.includes(`${publicUrl}/day/`));
    console.log('Range scoring passed.');
  } else {
    const rule = await turn('Считай прогулку за два балла за один раз. Только измени справочник.');
    assert.ok(rule.rubric.rules.some((item) => item.points === 2));
    assert.ok(!/[А-Яа-яЁё]/.test(JSON.stringify(rule.rubric)));
    assert.equal((await getEvents()).length, 0);
    const added = await turn(
      'Сегодня я один раз гулял в парке без телефона. Запиши это, пожалуйста.',
    );
    const events = await getEvents();
    assert.equal(events.length, 1);
    assert.equal(events[0]!.points, 2);
    assert.ok(!/[А-Яа-яЁё]/.test(events[0]!.title + events[0]!.context + events[0]!.description));
    const corrected = await turn(
      'Исправь эту запись: на самом деле я гулял вчера, в 18:30, а не сегодня.',
    );
    assert.equal(corrected.turn.thread_id, added.turn.thread_id);
    const after = await getEvents();
    assert.equal(after.length, 1);
    assert.equal(after[0]!.time, '18:30');
    assert.notEqual(after[0]!.date, events[0]!.date);
    await turn('Удали эту запись, пожалуйста.');
    assert.equal((await getEvents()).length, 0);
    const english = await turn(
      'Please count meditation as three points per session. Only update the scoring guide.',
    );
    assert.ok(!/[А-Яа-яЁё]/.test(String(english.turn.reply)));
    assert.ok(english.rubric.rules.some((item) => item.points === 3));
    assert.notEqual(english.turn.thread_id, corrected.turn.thread_id);
    assert.ok(english.threads.some((item) => item.summary));
    console.log(
      'Live Grok checks passed: rubric, English storage, Russian/English replies, add/edit/delete, thread routing, durable memory, duplicate delivery.',
    );
  }
} finally {
  sqlite.close();
}
