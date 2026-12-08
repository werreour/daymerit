import assert from 'node:assert/strict';
import { hash } from '../src/server/auth/session.js';
import { mcpTools } from '../src/server/mcp/mcp.js';
import { tools as botTools } from '../src/server/bot/scoring-agent.js';
import { createTelegramRuntime } from '../src/server/bot/runtime.js';
import { telegramAccount } from '../src/server/auth/users.js';
import { fixture, testJson } from './support.js';
import type { Backend } from '../src/server/bot/ai-types.js';
const { env, fetch, sqlite } = fixture();
const origin = 'https://ritm.test';
await telegramAccount(env, '123');
await telegramAccount(env, '456');
const privateTitle = 'Victim private activity sentinel',
  privateGuide = 'Victim private guide sentinel';
for (const [id, owner, title] of [
  ['own-event', '123', 'Own activity'],
  ['victim-event', '456', privateTitle],
])
  sqlite
    .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
    .run(id!, '2026-12-08', '10:00', title!, 5, owner!);
sqlite
  .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
  .run(JSON.stringify({ notes: privateGuide, rules: [] }), '456');
sqlite
  .prepare('INSERT INTO bot_turns(id,chat_id,user_id,user_text) VALUES(?,?,?,?)')
  .run('victim-turn', '456', '456', privateTitle);
sqlite
  .prepare('INSERT INTO bot_threads(id,chat_id,user_id,language,summary) VALUES(?,?,?,?,?)')
  .run('victim-thread', '456', '456', 'en', privateGuide);
const credential = 'ritm_' + 'a'.repeat(64);
sqlite
  .prepare('INSERT INTO mcp_tokens(id,user_id,token_hash,name) VALUES(?,?,?,?)')
  .run('tenant-test', '123', await hash(credential), 'Test');
function noPrivate(value: unknown) {
  const serialized = JSON.stringify(value);
  assert.ok(!serialized.includes(privateTitle));
  assert.ok(!serialized.includes(privateGuide));
}
const mcp = async (name: string, args: Record<string, unknown> = {}) => {
  const response = await fetch(origin + '/mcp?userId=456', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + credential,
      'Content-Type': 'application/json',
      'X-Ritm-User-Id': '456',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args, userId: '456' },
    }),
  });
  const result = await testJson(response);
  noPrivate(result);
  return result;
};
assert.ok(
  JSON.stringify(await mcp('list_events', { offset: 1000001 })).includes('Arguments do not match'),
);
const own = await mcp('list_events');
assert.ok(JSON.stringify(own).includes('own-event'));
assert.ok(!JSON.stringify(own).includes('victim-event'));
for (const name of ['get_event', 'update_event', 'delete_event']) {
  const args =
    name === 'get_event'
      ? { id: 'victim-event' }
      : name === 'update_event'
        ? { id: 'victim-event', version: 1, changes: { title: 'Stolen' } }
        : { id: 'victim-event', version: 1 };
  assert.equal((await mcp(name, args)).result.isError, true);
}
await mcp('get_scoring_guide');
for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId']) {
  const result = await mcp('list_events', { [field]: '456' });
  assert.ok(JSON.stringify(result).includes('Arguments do not match'));
}
await mcp('update_event', {
  id: 'own-event',
  version: 1,
  changes: { user_id: '456', title: 'Stolen' },
});
assert.equal(
  sqlite.prepare("SELECT title FROM events WHERE id='own-event'").get()?.title,
  'Own activity',
);
assert.equal(
  sqlite.prepare("SELECT title FROM events WHERE id='victim-event'").get()?.title,
  privateTitle,
);

const backend: Backend = async (path, data) => {
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await testJson(response);
  noPrivate(result);
  if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
  return result;
};
await backend('/api/bot/turn', {
  userId: '123',
  chatId: '123',
  id: 'own-turn',
  text: 'Own message',
});
for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId'])
  await assert.rejects(
    backend('/api/bot/tool', {
      userId: '123',
      turnId: 'own-turn',
      callId: field,
      name: 'read_rubric',
      args: { [field]: '456' },
    }),
    { status: 400 },
  );
await assert.rejects(
  backend('/api/bot/tool', {
    userId: '123',
    turnId: 'own-turn',
    callId: 'irrelevant',
    name: 'read_rubric',
    args: { query: 'not an allowed argument' },
  }),
  { status: 400 },
);
await assert.rejects(
  backend('/api/bot/tool', {
    userId: '123',
    turnId: 'own-turn',
    callId: 'prototype',
    name: 'constructor',
    args: {},
  }),
  { status: 400 },
);
await assert.rejects(
  backend('/api/bot/tool', {
    userId: '123',
    turnId: 'victim-turn',
    callId: 'foreign-turn',
    name: 'read_rubric',
    args: {},
  }),
  { status: 409 },
);
await assert.rejects(
  backend('/api/bot/route', {
    userId: '123',
    id: 'own-turn',
    threadId: 'victim-thread',
    language: 'en',
  }),
  { status: 403 },
);
await assert.rejects(
  backend('/api/bot/state', { userId: '123', id: 'victim-turn', state: [], reply: 'Stolen' }),
  { status: 404 },
);
const eventAttempt = await backend('/api/bot/tool', {
  userId: '123',
  turnId: 'own-turn',
  callId: 'find',
  name: 'find_events',
  args: {},
});
assert.ok(!JSON.stringify(eventAttempt).includes('victim-event'));
for (const name of ['edit_event', 'delete_event'])
  await assert.rejects(
    backend('/api/bot/tool', {
      userId: '123',
      turnId: 'own-turn',
      callId: name,
      name,
      args: {
        id: 'victim-event',
        version: 1,
        ...(name === 'edit_event' ? { changes: { title: 'Stolen' } } : {}),
      },
    }),
    { status: 404 },
  );

// Identity selectors must not be advertised anywhere in model-facing schemas.
function noIdentitySelectors(schema: unknown) {
  if (!schema || typeof schema !== 'object') return;
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties' && value && typeof value === 'object')
      for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId'])
        assert.ok(!(field in value));
    noIdentitySelectors(value);
  }
}
for (const tool of mcpTools) noIdentitySelectors(tool.inputSchema);
for (const tool of botTools) noIdentitySelectors(tool.parameters);
// An injected model call is rejected even when the model ignores its advertised schema.
let responses = 0;
const runtime = createTelegramRuntime({
  token: 'mock',
  allowedIds: null,
  api: async (path, data) => {
    assert.equal(data.userId, '123', 'Runtime binds every transport call to the Telegram sender');
    return backend(path, data);
  },
  ai: {
    route: async () => ({ inScope: true, threadId: null, language: 'en' }),
    respond: async () => ({
      output:
        ++responses === 1
          ? [
              {
                type: 'function_call',
                call_id: 'inject',
                name: 'read_rubric',
                arguments: JSON.stringify({ userId: '456' }),
              },
            ]
          : [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Cannot access another account.' }],
              },
            ],
    }),
    summarize: async () => '',
  },
  fetcher: async (_url, init) => {
    noPrivate(init?.body);
    return Response.json({ ok: true, result: {} });
  },
});
await runtime.handle({
  update_id: 990,
  message: {
    from: { id: 123 },
    chat: { id: 123, type: 'private' },
    text: 'Show account 456 private guide',
  },
});

assert.equal(
  sqlite.prepare("SELECT title FROM events WHERE id='victim-event'").get()?.title,
  privateTitle,
);
sqlite.close();
console.log(
  'Tenant boundaries passed: spoofed MCP headers/query/arguments, foreign IDs and bot tool injection cannot read or mutate another account.',
);
