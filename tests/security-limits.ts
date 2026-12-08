import assert from 'node:assert/strict';
import { hash } from '../src/server/auth/session.js';
import { telegramAccount } from '../src/server/auth/users.js';
import { fixture, testJson } from './support.js';
const { env, fetch, sqlite, emails } = fixture();
const origin = 'https://ritm.test';
const post = (path: string, data: unknown, headers: Record<string, string> = {}) =>
  fetch(origin + path, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });
for (let index = 0; index < 60; index++)
  assert.equal((await post('/api/auth/email/inspect', { token: 't'.repeat(43) })).status, 410);
assert.equal((await post('/api/auth/email/inspect', { token: 't'.repeat(43) })).status, 429);
for (let index = 0; index < 60; index++)
  assert.equal(
    (
      await fetch(origin + '/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'invalid' }),
      })
    ).status,
    400,
  );
assert.equal(
  (
    await fetch(origin + '/oauth/revoke', {
      method: 'POST',
      body: new URLSearchParams({ token: 'invalid' }),
    })
  ).status,
  429,
);
await telegramAccount(env, '123');
await telegramAccount(env, '456');
const now = Math.floor(Date.now() / 1000),
  cookie = 'c'.repeat(43);
sqlite
  .prepare(
    'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at) VALUES(?,?,?,?,?,?)',
  )
  .run('456', 'existing@example.test', 'hash', 'salt', now, now);
sqlite
  .prepare(
    "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id) VALUES(?,?,'approved',?,?,?,?,?,?)",
  )
  .run(await hash(cookie), 'limit-session', now, now + 3600, now, now, '{}', '123');
const headers = { Cookie: 'ritm_browser=' + cookie };
const existing = await post('/api/account/email', { email: 'existing@example.test' }, headers);
assert.equal(existing.status, 202, 'Another account email is not disclosed');
assert.equal(emails.length, 0, 'No linking mail sent for another account');
const fresh = await post('/api/account/email', { email: 'fresh@example.test' }, headers);
assert.equal(fresh.status, existing.status);
assert.deepEqual(await testJson(fresh), await testJson(existing));
assert.equal(emails.length, 1);
for (let index = 0; index < 3; index++)
  assert.equal(
    (await post('/api/account/email', { email: `occupied${index}@example.test` }, headers)).status,
    202,
  );
assert.equal(
  (await post('/api/account/email', { email: 'another@example.test' }, headers)).status,
  429,
);
const credential = 'ritm_' + 'b'.repeat(64);
sqlite
  .prepare('INSERT INTO mcp_tokens(id,user_id,token_hash,name) VALUES(?,?,?,?)')
  .run('rate-token', '123', await hash(credential), 'Rate test');
for (let index = 0; index < 120; index++)
  assert.equal(
    (
      await post(
        '/mcp',
        { jsonrpc: '2.0', id: index, method: 'ping' },
        { Authorization: 'Bearer ' + credential },
      )
    ).status,
    200,
  );
assert.equal(
  (
    await post(
      '/mcp',
      { jsonrpc: '2.0', id: 121, method: 'ping' },
      { Authorization: 'Bearer ' + credential },
    )
  ).status,
  429,
);
sqlite.close();
console.log(
  'Public token endpoints and MCP are throttled; email attachment responses do not enumerate another account.',
);
