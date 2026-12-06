import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { database } from './database.js';
import worker from './support.js';
const { DB, sqlite } = database();
const env = {
  DB,
  APP_TOKEN: 'sdk-test-internal-key'.repeat(3),
  TELEGRAM_ALLOWED_USER_IDS: '123',
  ASSETS: { fetch: () => new Response('asset') },
};
const minted = await worker.fetch(
  new Request('https://ritm.test/api/mcp/tokens', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'SDK test' }),
  }),
  env,
);
const { token } = await minted.json();
const transport = new StreamableHTTPClientTransport(new URL('https://ritm.test/mcp'), {
  requestInit: { headers: { Authorization: 'Bearer ' + token } },
  fetch: async (url, init) => worker.fetch(new Request(url, init), env),
});
const client = new Client({ name: 'Ritm integration check', version: '1.0.0' });
await client.connect(transport);
assert.equal((await client.listTools()).tools.length, 7);
const created = await client.callTool({
  name: 'create_event',
  arguments: {
    id: 'sdk-event',
    date: '2026-12-07',
    time: '10:00',
    title: 'Direct agent record',
    points: 7,
  },
});
assert.equal(created.isError, undefined);
assert.equal(
  z.object({ event: z.object({ points: z.number() }) }).parse(created.structuredContent).event
    .points,
  7,
);
const listed = await client.callTool({ name: 'list_events', arguments: {} });
assert.equal(
  z.object({ events: z.array(z.unknown()) }).parse(listed.structuredContent).events.length,
  1,
);
const guide = await client.callTool({ name: 'get_scoring_guide', arguments: {} });
const updated = await client.callTool({
  name: 'update_scoring_guide',
  arguments: {
    version: z.object({ version: z.number() }).parse(guide.structuredContent).version,
    document: {
      notes: 'Assess effort.',
      rules: [
        {
          id: 'work',
          title: 'Focused work',
          unit: 'session',
          points: { min: 1, max: 10 },
          criteria: 'Choose a score based on effort and progress.',
        },
      ],
    },
  },
});
assert.equal(
  z
    .object({ rules: z.array(z.object({ points: z.object({ max: z.number() }) })) })
    .parse(updated.structuredContent).rules[0]!.points.max,
  10,
);
await client.close();
sqlite.close();
console.log(
  'Official MCP SDK client connected and completed direct event/guide writes without AI.',
);
