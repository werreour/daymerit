import assert from 'node:assert/strict';
import { localConfig } from '../scripts/local-config.js';
import { createXai, processScoringMessage } from '../src/server/bot/scoring-agent.js';
import { testJson } from './support.js';
if (process.env.DAYMERIT_LIVE_TESTS !== 'true')
  throw Error('Live checks require DAYMERIT_LIVE_TESTS=true and may call paid AI.');
const config = localConfig();
const userId = config.TELEGRAM_ALLOWED_USER_IDS.split(/[\s,]+/).find(Boolean) || '123';
const base = 'http://127.0.0.1:8766';
const api = async (path: string, data: Record<string, unknown>) => {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const body = await testJson(r);
  if (!r.ok) throw Object.assign(new Error(body.error), { status: r.status });
  return body;
};
const getEvents = async () =>
  (
    await testJson(
      await fetch(base + '/api/events', {
        headers: { Authorization: 'Bearer ' + config.APP_TOKEN },
      }),
    )
  ).events;
assert.equal((await getEvents()).length, 0, 'Run only in an empty local test database.');
const ai = createXai({ key: process.env.XAI_API_KEY || '' });
const chatId = '-999987650';
let sequence = Date.now();
let last;
async function turn(text: string) {
  const update = { update_id: ++sequence };
  const replies: string[] = [];
  await processScoringMessage({
    update,
    userId,
    chatId,
    text,
    api,
    ai,
    send: async (text) => {
      replies.push(text);
    },
  });
  assert.equal(replies.length, 1);
  console.log('Reply:', replies[0]);
  const snapshot = await api('/api/bot/turn', { id: 'telegram-' + sequence, chatId, userId, text });
  last = {
    update,
    userId,
    chatId,
    text,
    api,
    ai,
    send: async () => {
      throw Error('Delivered turn repeated');
    },
  };
  await processScoringMessage(last);
  return snapshot;
}
const rule = await turn('Считай прогулку за два балла за один раз. Только измени справочник.');
assert.ok(rule.rubric.rules.some((r) => r.points === 2));
assert.ok(!/[А-Яа-яЁё]/.test(JSON.stringify(rule.rubric)));
assert.equal((await getEvents()).length, 0);
const added = await turn('Сегодня я один раз гулял в парке без телефона. Запиши это, пожалуйста.');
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
assert.ok(english.rubric.rules.some((r) => r.points === 3));
assert.notEqual(english.turn.thread_id, corrected.turn.thread_id);
assert.ok(english.threads.some((t) => t.summary));
console.log(
  'Live Grok checks passed: rubric, English storage, Russian/English replies, add/edit/delete, thread routing, durable memory, duplicate delivery.',
);
