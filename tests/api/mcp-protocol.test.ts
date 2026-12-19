import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { Calendar } from '../../src/server/use-cases/calendar.js';
import { z } from 'zod';
import { fixture, issueTestMcpAccess } from '../support.js';

describe('MCP protocol validation and hardening', () => {
  const { env, fetch, sqlite } = fixture();
  let token = '';

  const rpcError = z.object({
    jsonrpc: z.literal('2.0'),
    error: z.object({ code: z.number().negative(), message: z.string() }),
  });

  beforeAll(async () => {
    const access = await issueTestMcpAccess(env, '123');
    token = access.token;
  });

  afterAll(() => {
    sqlite.close();
  });

  async function call(body: unknown, extra: Record<string, string> = {}) {
    return fetch('https://ritm.test/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
  }

  test('unexpected tool failures produce a safe diagnostic without request contents', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const read = vi
      .spyOn(Calendar.prototype, 'getActivity')
      .mockRejectedValueOnce(new TypeError('sensitive details'));
    try {
      const response = await call({
        jsonrpc: '2.0',
        id: 41,
        method: 'tools/call',
        params: { name: 'get_event', arguments: { id: 'private-event' } },
      });
      const data = z
        .object({
          result: z.object({
            isError: z.literal(true),
            content: z.array(z.object({ text: z.string() })),
          }),
        })
        .parse(await response.json());
      assert.equal(data.result.content[0]?.text, 'Could not process the request.');
      assert.deepEqual(log.mock.calls, [
        ['MCP operation failed', { tool: 'get_event', kind: 'TypeError' }],
      ]);
    } finally {
      log.mockRestore();
      read.mockRestore();
    }
  });

  test('rejects malformed params envelopes without leaking SQL errors', async () => {
    for (const params of ['not-an-object', [], { _meta: 'not-an-object' }, { _meta: [] }]) {
      const response = await call({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
      const error = rpcError.parse(await response.json());
      assert.ok(error.error.code < 0);
      assert.ok(!error.error.message.includes('SELECT'));
    }
  });

  test('validates protocol version, Accept, body size, resource binding, and security headers', async () => {
    const badVersion = await call(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { 'MCP-Protocol-Version': 'invalid' },
    );
    assert.equal(badVersion.status, 400);
    rpcError.parse(await badVersion.json());

    const badAccept = await call(
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      { Accept: 'image/png' },
    );
    assert.equal(badAccept.status, 406);

    const oversized = await call({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
      padding: 'x'.repeat(150_001),
    });
    assert.equal(oversized.status, 413);
    assert.equal(rpcError.parse(await oversized.clone().json()).error.code, -32000);

    assert.equal((await call({ jsonrpc: '2.0', id: 5, method: 'ping' })).status, 200);

    const wrongResource = await fetch('https://other-resource.test/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/list' }),
    });
    assert.equal(wrongResource.status, 401, 'Access tokens are bound to their issued resource');

    const modern = await call(
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'Modern test', version: '1.0.0' },
          },
        },
      },
      { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' },
    );
    const modernText = await modern.clone().text();
    assert.equal(modern.status, 200, modernText);
    const modernBody = z
      .object({ result: z.object({ tools: z.array(z.unknown()) }) })
      .parse(await modern.json());
    assert.equal(modernBody.result.tools.length, 9);

    for (const response of [modern, badVersion, badAccept, oversized, wrongResource]) {
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
    }
  });

  test('handles Content-Type parsing and sanitizes stream read errors', async () => {
    const mediaBody = { jsonrpc: '2.0', id: 900, method: 'ping' };
    assert.equal(
      (await call(mediaBody, { 'Content-Type': 'Application/JSON; charset=utf-8' })).status,
      200,
    );
    const wrongMedia = await call(mediaBody, { 'Content-Type': 'application/json-patch+json' });
    assert.equal(wrongMedia.status, 415);
    assert.equal(rpcError.parse(await wrongMedia.json()).error.code, -32000);

    const requestOptions: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      duplex: 'half',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: new ReadableStream({
        start(controller) {
          controller.error(Error('SECRET internal SQL failure'));
        },
      }),
    };
    const streamFailure = await fetch('https://ritm.test/mcp', requestOptions);
    assert.equal(streamFailure.status, 500);
    const streamError = rpcError.parse(await streamFailure.json());
    assert.equal(streamError.error.message, 'Could not parse request body.');
    assert.equal(streamError.error.code, -32000);
  });

  test('advertises existing-or-preferred language policy and saves non-English events via MCP', async () => {
    const initialized = await call({
      jsonrpc: '2.0',
      id: 910,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'Language policy test', version: '1.0.0' },
      },
    });
    assert.equal(initialized.status, 200);
    const initBody = z
      .object({ result: z.object({ instructions: z.string() }) })
      .parse(await initialized.json());
    assert.match(initBody.result.instructions, /existing language of the guide and events/i);
    assert.match(initBody.result.instructions, /preferred language from get_preferences/i);
    assert.match(initBody.result.instructions, /multilingual/i);
    assert.match(initBody.result.instructions, /likely to recur/);
    assert.match(initBody.result.instructions, /Wait for the owner’s choice/);
    assert.match(initBody.result.instructions, /Never turn a one-time score into a rule/);
    assert.doesNotMatch(initBody.result.instructions, /Events stay English/i);

    const listed = await call({ jsonrpc: '2.0', id: 911, method: 'tools/list' });
    assert.equal(listed.status, 200);
    const listedBody = z
      .object({
        result: z.object({
          tools: z.array(z.object({ name: z.string(), description: z.string() })),
        }),
      })
      .parse(await listed.json());
    const descriptions = new Map(
      listedBody.result.tools.map((tool) => [tool.name, tool.description]),
    );

    for (const name of [
      'get_preferences',
      'get_scoring_guide',
      'update_scoring_guide',
      'create_event',
    ]) {
      const description = descriptions.get(name) ?? '';
      assert.match(description, /preferred language/i, `${name} mentions preferred language`);
      assert.match(description, /multilingual/i, `${name} mentions multilingual override`);
      assert.doesNotMatch(description, /English/i, `${name} does not mandate English`);
    }
    const createDescription = descriptions.get('create_event') ?? '';
    assert.match(createDescription, /existing language of the scoring guide and existing events/i);

    const updateEventDescription = descriptions.get('update_event') ?? '';
    assert.match(updateEventDescription, /existing language/i);
    assert.match(updateEventDescription, /multilingual/i);
    assert.doesNotMatch(updateEventDescription, /English/i);

    const neutral = await call({
      jsonrpc: '2.0',
      id: 9111,
      method: 'tools/call',
      params: {
        name: 'create_event',
        arguments: {
          id: 'mcp-neutral',
          date: '2026-12-08',
          time: '14:30',
          title: 'Приём у врача',
          points: 0,
          context: '',
          description: '',
        },
      },
    });
    const neutralBody = z.object({
      result: z.object({
        structuredContent: z.object({ event: z.object({ points: z.literal(0) }) }),
      }),
    });
    neutralBody.parse(await neutral.json());
    const created = await call({
      jsonrpc: '2.0',
      id: 912,
      method: 'tools/call',
      params: {
        name: 'create_event',
        arguments: {
          id: 'mcp-ru-event',
          date: '2026-12-09',
          time: '11:30',
          title: 'Утренняя пробежка',
          points: 5,
          context: 'Парк',
          description: 'Пять километров',
        },
      },
    });
    assert.equal(created.status, 200);
    const createdBody = z
      .object({
        result: z.object({
          isError: z.boolean().optional(),
          structuredContent: z.object({
            event: z.object({ title: z.string(), context: z.string(), description: z.string() }),
          }),
        }),
      })
      .parse(await created.json());
    assert.equal(createdBody.result.isError, undefined);
    assert.equal(createdBody.result.structuredContent.event.title, 'Утренняя пробежка');
    assert.equal(createdBody.result.structuredContent.event.context, 'Парк');
    assert.equal(createdBody.result.structuredContent.event.description, 'Пять километров');
  });
});
