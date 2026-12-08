import assert from 'node:assert/strict';
import { z } from 'zod';
import type { Ai } from '../src/server/bot/ai-types.js';
import { modelItem } from '../src/server/bot/ai-types.js';
import { processScoringMessage } from '../src/server/bot/scoring-agent.js';
import { fixture } from './support.js';
const { env: config, fetch, sqlite } = fixture();
const userId = config.TELEGRAM_ALLOWED_USER_IDS.split(/[\s,]+/).find(Boolean) || '123';
async function api(path: string, data: Record<string, unknown>) {
  const response = await fetch('http://127.0.0.1:8766' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw Object.assign(Error(value.error), { status: response.status });
  return value;
}
const chatId = '-999987652';
const prefix = 'memory-' + crypto.randomUUID();
const threadId = prefix + '-0';
for (let index = 0; index < 20; index++) {
  const id = prefix + '-' + index;
  await api('/api/bot/turn', { id, chatId, userId, text: 'Older message ' + index });
  await api('/api/bot/route', {
    id,
    userId,
    threadId: index ? threadId : null,
    language: 'English',
  });
  await api('/api/bot/state', {
    id,
    userId,
    state: [],
    reply: 'Older reply ' + index,
    delivered: true,
  });
}
await api('/api/bot/summary', {
  id: prefix + '-19',
  userId,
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
  userId,
  text: 'What about that early event?',
  api,
  ai,
  send: async (text) => assert.equal(text, 'I remember event ABC.'),
});
assert.equal(calls, 1);
console.log(
  'Long conversation check passed: 20 stored exchanges, bounded recent context, summary memory, resumed thread.',
);

sqlite.close();
