if (process.env.DAYMERIT_LIVE_TESTS !== 'true') {
  throw Error('Live checks require DAYMERIT_LIVE_TESTS=true and may call paid AI.');
}
// Optional live model check. Only synthetic records in an in-memory database; no Telegram messages.
import assert from 'node:assert/strict';
import { publicOrigin } from '../src/shared/config.js';
import { existsSync } from 'node:fs';
import { BotStore } from '../src/server/models/bot.js';
import { acceptBotRegistration } from '../src/server/models/users.js';
import { createXai, processScoringMessage } from '../src/server/use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../src/server/use-cases/bot/service.js';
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
  ASSETS: { fetch: () => new Response('assets') },
  ...createMemoryRateLimits().bindings,
  DB,
};
const profile = await acceptBotRegistration(env, '123');
const bot = createDirectBotService(new BotStore(env, profile.id), profile);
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
  profile.id,
);
let calls = 0;
const ai = createXai({
  key: process.env.XAI_API_KEY,
  model: process.env.XAI_MODEL || 'grok-4.7',
  routerModel: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
  beforeRequest: async () => console.log(`Live model request ${++calls}`),
});
let reply = '';
const publicUrl = publicOrigin(process.env.PUBLIC_URL);
await processScoringMessage({
  publicUrl,
  turnId: `telegram-${1}`,
  chatId: 123,
  text: 'I walked for 30 minutes at a moderate pace today. Please record it.',
  bot,
  ai,
  send: async (text) => {
    reply = text;
    console.log('Confirmation received');
  },
});
const rows = sqlite.prepare('SELECT * FROM events WHERE user_id=?').all(profile.id);
assert.equal(rows.length, 1);
assert.equal(rows[0]!.points, 4);
assert.match(String(rows[0]!.context), /Scoring:/);
assert.ok(reply.includes(`${publicUrl}/day/`));
sqlite.close();
console.log('Live Grok range scoring passed: 4 points, saved reason, direct day link.');
