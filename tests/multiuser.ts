import assert from 'node:assert/strict';
import { catalogs, languages } from '../src/client/i18n/index.js';
import { hash } from '../src/server/auth/session.js';
import { scoreForRule, validateDocument } from '../src/shared/rubric.js';
import { ensureUser } from '../src/server/auth/users.js';
import { database } from './database.js';
import worker from './support.js';
const { DB, sqlite } = database();
const env = {
  DB,
  APP_TOKEN: 'test-internal-key'.repeat(3),
  TELEGRAM_ALLOWED_USER_IDS: '123,456',
  TELEGRAM_BOT_USERNAME: 'TestBot',
  ASSETS: { fetch: () => new Response('asset') },
};
const api = async (
  user: string,
  path: string,
  method = 'GET',
  data?: unknown,
  headers: Record<string, string> = {},
) =>
  worker.fetch(
    new Request('https://ritm.test' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + env.APP_TOKEN,
        'X-Ritm-User-Id': user,
        'Content-Type': 'application/json',
        ...headers,
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    }),
    env,
  );
const fail = (message: string, status = 400) => {
  throw Object.assign(Error(message), { status });
};
// Older rows stay with the original owner, never the first new member to sign in.
sqlite
  .prepare('INSERT INTO events(id,date,time,title,points) VALUES(?,?,?,?,?)')
  .run('legacy-record', '2026-12-01', '10:00', 'Existing activity', 2);
await ensureUser(env, '456');
assert.equal((await (await api('456', '/api/events')).json()).events.length, 0);
await ensureUser(env, '123');
assert.equal((await (await api('123', '/api/events')).json()).events.length, 1);
assert.equal(
  sqlite.prepare('SELECT user_id FROM events WHERE id=?').get('legacy-record')!.user_id,
  '123',
);
const event = {
  id: 'owner-event',
  date: '2026-12-05',
  time: '12:00',
  title: 'A walk',
  points: 4,
  context: 'Quiet afternoon',
  description: 'Walked by the river.',
};
assert.equal((await api('123', '/api/events', 'POST', event)).status, 201);
assert.equal((await api('123', '/api/events', 'POST', event)).status, 201);
for (const method of ['GET', 'PATCH', 'DELETE'])
  assert.equal(
    (
      await api(
        '456',
        '/api/events/owner-event?version=1',
        method,
        method === 'PATCH' ? { version: 1, title: 'Stolen' } : undefined,
      )
    ).status,
    404,
  );
assert.equal((await api('456', '/api/events', 'POST', event)).status, 409);
const range = {
  id: 'walk',
  title: 'Walking',
  unit: 'walk',
  criteria: 'One point for a short walk, up to ten for a long, demanding walk.',
  points: { min: 1, max: 10 },
};
validateDocument({ notes: 'Walking rules', rules: [range] }, fail);
assert.equal(scoreForRule(range, 2, 4, 'A medium walk.', fail), 8);
assert.throws(() => scoreForRule(range, 1, 11, 'Long walk', fail));
assert.throws(() => scoreForRule(range, 1, 3, '', fail));
assert.throws(() => scoreForRule(range, 1, undefined, 'Unclear', fail));
assert.throws(() =>
  validateDocument({ notes: '', rules: [{ ...range, points: { min: 10, max: 1 } }] }, fail),
);
const guide = await (await api('123', '/api/rubric')).json();
assert.equal(
  (
    await api('123', '/api/rubric', 'PUT', {
      version: guide.version,
      document: { notes: 'Owner guide', rules: [range] },
    })
  ).status,
  200,
);
assert.equal(
  (
    await api('123', '/api/rubric', 'PUT', {
      version: guide.version,
      document: { notes: 'Stale', rules: [] },
    })
  ).status,
  409,
);
assert.equal((await (await api('456', '/api/rubric')).json()).rules.length, 0);
const tokenResponse = await api('123', '/api/mcp/tokens', 'POST', { name: 'Test agent' });
assert.equal(tokenResponse.status, 201);
const token = await tokenResponse.json();
const mcp = async (method: string, params: unknown, id = 1, key = token.token) =>
  worker.fetch(
    new Request('https://ritm.test/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    }),
    env,
  );
assert.equal((await mcp('initialize', { protocolVersion: '2025-11-25' })).status, 200);
assert.equal((await (await mcp('tools/list', {})).json()).result.tools.length, 7);
assert.equal((await mcp('tools/list', {}, 1, 'invalid')).status, 401);
let result = await (
  await mcp('tools/call', { name: 'create_event', arguments: { ...event, id: 'mcp-event' } })
).json();
assert.ok(!result.result.isError, JSON.stringify(result));
assert.equal(
  (await (await mcp('tools/call', { name: 'get_event', arguments: { id: 'mcp-event' } })).json())
    .result.structuredContent.event.user_id,
  '123',
);
assert.equal((await api('456', '/api/events/mcp-event')).status, 404);
result = await (
  await mcp('tools/call', {
    name: 'update_event',
    arguments: { id: 'mcp-event', version: 1, changes: { points: 8 } },
  })
).json();
assert.equal(result.result.structuredContent.event.points, 8);
result = await (
  await mcp('tools/call', { name: 'delete_event', arguments: { id: 'mcp-event', version: 1 } })
).json();
assert.equal(result.result.isError, true);
result = await (
  await mcp('tools/call', { name: 'delete_event', arguments: { id: 'mcp-event', version: 2 } })
).json();
assert.equal(result.result.structuredContent.ok, true);
assert.equal((await api('456', '/api/mcp/tokens/' + token.id, 'DELETE')).status, 200);
assert.equal((await mcp('tools/list', {})).status, 200, 'Another user cannot revoke the token');
await api('123', '/api/mcp/tokens/' + token.id, 'DELETE');
assert.equal((await mcp('tools/list', {})).status, 401, 'Revoked tokens immediately stop working');
assert.equal((await api('123', '/api/profile', 'PATCH', { language: 'ja' })).status, 200);
assert.equal((await (await api('456', '/api/profile')).json()).language, 'en');
assert.equal((await api('123', '/api/profile', 'PATCH', { language: 'unsupported' })).status, 400);
// Bot range scoring uses the same isolated guide and enforces the chosen value.
const bot = async (name: string, data: Record<string, unknown>) =>
  api('123', '/api/bot/' + name, 'POST', { userId: '123', ...data });
await bot('turn', { id: 'range-turn', chatId: '123', text: 'Record walking' });
const current = await (await api('123', '/api/rubric')).json();
const add = {
  turnId: 'range-turn',
  callId: 'range-call',
  name: 'add_event',
  args: {
    date: '2026-12-06',
    time: '12:00',
    title: 'Walking',
    description: 'A medium walk',
    context: '',
    ruleId: 'walk',
    rubricVersion: current.version,
    quantity: 1,
    unitPoints: 5,
    scoreReason: 'A moderate length walk.',
  },
};
const response = await bot('tool', add);
assert.equal(response.status, 200, await response.clone().text());
const recorded = await response.json();
assert.equal(recorded.event.points, 5);
assert.match(recorded.event.context, /Scoring:/);
assert.deepEqual(
  await (await bot('tool', add)).json(),
  recorded,
  'Retry does not create another record',
);
assert.equal((await api('456', '/api/events/' + recorded.event.id)).status, 404);
await bot('route', { id: 'range-turn', threadId: null, language: 'English' });
const ownTurn = await api('456', '/api/bot/turn', 'POST', {
  userId: '456',
  id: 'second-user-turn',
  chatId: '456',
  text: 'My private conversation',
});
assert.equal((await ownTurn.json()).threads.length, 0);
assert.equal(
  (
    await api('456', '/api/bot/route', 'POST', {
      userId: '456',
      id: 'second-user-turn',
      threadId: 'range-turn',
      language: 'English',
    })
  ).status,
  403,
);
const forbidden = await api('456', '/api/bot/tool', 'POST', {
  userId: '456',
  turnId: 'range-turn',
  callId: 'steal',
  name: 'find_events',
  args: {},
});
assert.equal(forbidden.status, 409);
// Browser identities come from the approved cookie, never a caller-supplied user ID.
const rawCookie = 'a'.repeat(43),
  timestamp = Math.floor(Date.now() / 1000);
sqlite
  .prepare(
    'INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata,telegram_user_id) VALUES(?,?,?,?,?,?,?,?)',
  )
  .run(
    await hash(rawCookie),
    'test-session',
    'approved',
    timestamp + 600,
    timestamp + 3600,
    timestamp,
    '{}',
    '123',
  );
const browser = await worker.fetch(
  new Request('https://ritm.test/api/events', {
    headers: { Cookie: 'ritm_browser=' + rawCookie, 'X-Ritm-User-Id': '456' },
  }),
  env,
);
assert.equal(browser.status, 200);
assert.ok((await browser.json()).events.some((event) => event.id === 'owner-event'));
const stranger = await worker.fetch(
  new Request('https://ritm.test/api/events', { headers: { 'X-Ritm-User-Id': '123' } }),
  env,
);
assert.equal(stranger.status, 401);
assert.ok(!catalogs.ja!['Points for the week']!.includes('今週'));
assert.ok(!catalogs.zh!['Points for the month']!.includes('本月'));
assert.equal(Object.keys(catalogs).length, 10);
for (const code of Object.keys(languages))
  assert.deepEqual(Object.keys(catalogs[code]!), Object.keys(catalogs.en!));
sqlite.close();
console.log(
  'Passed: legacy ownership, user isolation, MCP CRUD/revocation, guide ranges, retries, languages.',
);
