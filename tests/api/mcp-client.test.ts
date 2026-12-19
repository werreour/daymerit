import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { z } from 'zod';
import { database } from '../database.js';
import worker, { createMemoryRateLimits, issueTestMcpAccess } from '../support.js';

describe('MCP SDK StreamableHTTP client integration', () => {
  const { DB, sqlite } = database();
  const env = {
    DB,
    ...createMemoryRateLimits().bindings,
    ASSETS: { fetch: () => new Response('asset') },
  };
  let client: Client | null = null;

  afterAll(async () => {
    await client?.close();
    sqlite.close();
  });

  test('connects, lists tools, and performs direct event and scoring guide operations', async () => {
    const { token } = await issueTestMcpAccess(env, '123');
    const transport = new StreamableHTTPClientTransport(new URL('https://ritm.test/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (url, init) => worker.fetch(new Request(url, init), env),
    });
    client = new Client({ name: 'Ritm integration check', version: '1.0.0' });
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 9);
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
  });
});
