import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { z } from 'zod';
import { fixture, issueTestMcpAccess } from './support.js';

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
    assert.equal(modernBody.result.tools.length, 7);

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
});
