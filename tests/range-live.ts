if (process.env.DAYMERIT_LIVE_TESTS !== 'true')
  throw Error('Live checks require DAYMERIT_LIVE_TESTS=true and may call paid AI.');
// Optional live model check. Only synthetic records in an in-memory database; no Telegram messages.
import assert from 'node:assert/strict';
import { createXai, processScoringMessage } from '../src/server/bot/scoring-agent.js';
import { ensureUser } from '../src/server/auth/users.js';
import { database } from './database.js';
import worker from './support.js';
process.loadEnvFile('.env');
if (!process.env.XAI_API_KEY) throw Error('Missing local xAI key');
const { DB, sqlite } = database();
const env = {
  ASSETS: { fetch: () => new Response('assets') },
  DB,
  APP_TOKEN: 'live-range-test-internal-key'.repeat(2),
  TELEGRAM_ALLOWED_USER_IDS: '123',
};
await ensureUser(env, '123');
sqlite.prepare('UPDATE user_rubrics SET document=? WHERE user_id=?').run(
  JSON.stringify({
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
  }),
  '123',
);
const api = async (path: string, data: Record<string, unknown>) => {
  const r = await worker.fetch(
    new Request('https://ritm.test' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.APP_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
    env,
  );
  const result = await r.json();
  if (!r.ok) throw Object.assign(Error(result.error), { status: r.status });
  return result;
};
let calls = 0;
const ai = createXai({
  key: process.env.XAI_API_KEY,
  model: process.env.XAI_MODEL || 'grok-4.7',
  routerModel: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
  beforeRequest: async () => console.log('Live model request ' + ++calls),
});
let reply = '';
await processScoringMessage({
  update: { update_id: 1 },
  userId: '123',
  chatId: 123,
  text: 'I walked for 30 minutes at a moderate pace today. Please record it.',
  api,
  ai,
  send: async (text) => {
    reply = text;
    console.log('Confirmation received');
  },
});
const rows = sqlite.prepare('SELECT * FROM events WHERE user_id=?').all('123');
assert.equal(rows.length, 1);
assert.equal(rows[0]!.points, 4);
assert.match(String(rows[0]!.context), /Scoring:/);
assert.match(reply, /https:\/\/daymerit.io/);
sqlite.close();
console.log('Live Grok range scoring passed: 4 points, saved reason, direct day link.');
