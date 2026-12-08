import assert from 'node:assert/strict';
import { hash } from '../src/server/auth/session.js';
import { readBody } from '../src/server/http.js';
import { ensureUser } from '../src/server/auth/users.js';
import { passwordRequest, cookie, fixture, tokenFrom } from './support.js';
const { env, fetch, sqlite, emails } = fixture();
const origin = 'https://ritm.test';
await ensureUser(env, '123');
const secret = 'c'.repeat(43),
  now = Math.floor(Date.now() / 1000);
sqlite
  .prepare(
    "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id) VALUES(?,?,'approved',?,?,?,?,?,?)",
  )
  .run(await hash(secret), await hash('challenge'), now, now + 3600, now, now, '{}', '123');
const request = async (path: string, data: unknown, session = 'ritm_browser=' + secret) =>
  fetch(origin + path, {
    method: 'POST',
    headers: { Origin: origin, Cookie: session, 'Content-Type': 'application/json' },
    body: JSON.stringify(await passwordRequest(env, path, data)),
  });
const added = await request('/api/account/email', { email: 'attach@example.test', language: 'en' });
assert.equal(added.status, 202);
assert.equal(
  sqlite.prepare('SELECT * FROM account_emails').all().length,
  0,
  'Unverified email never attached',
);
const token = tokenFrom(emails[0]?.text || '');
assert.equal(
  (await request('/api/auth/email/complete', { token, password: 'safe-password-123' }, '')).status,
  401,
  'Another browser cannot attach email',
);
const complete = await request('/api/auth/email/complete', {
  token,
  password: 'safe-password-123',
});
assert.equal(complete.status, 200);
assert.equal(
  (await request('/api/account/email', { email: 'replace@example.test' }, cookie(complete))).status,
  409,
);
// Body limits apply to streamed bytes even when no Content-Length is supplied.
let cancelled = false;
const stream = new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(new Uint8Array(100));
    controller.enqueue(new Uint8Array(100));
  },
  cancel() {
    cancelled = true;
  },
});
await assert.rejects(
  readBody(
    new Request(origin, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit),
    150,
  ),
  /too large/,
);
assert.equal(cancelled, true);
assert.equal(
  (
    await fetch(origin + '/api/profile', {
      method: 'PATCH',
      headers: {
        Origin: 'https://evil.test',
        Cookie: cookie(complete),
        'Content-Type': 'application/json',
      },
      body: '{"language":"ru"}',
    })
  ).status,
  403,
);
for (let i = 0; i < 55; i++)
  sqlite
    .prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run('page-' + i, '2026-12-01', '10:00', 'Synthetic ' + i, 1, '', '', '123');
const read = (query = '') =>
  fetch(origin + '/api/events' + query, { headers: { Cookie: cookie(complete) } });
const first = await (await read()).json();
assert.equal(first.events.length, 50);
assert.equal(first.nextCursor, 50);
const second = await (await read('?cursor=50&snapshot=' + String(first.snapshot))).json();
assert.equal(second.events.length, 5);
sqlite.prepare('UPDATE events SET points=2 WHERE id=?').run('page-0');
assert.equal(
  (await read('?cursor=50&snapshot=' + String(first.snapshot))).status,
  409,
  'Concurrent changes invalidate the remaining pages',
);
// Credentials issued before verification enforcement must not bypass it.
const legacyToken = 'ritm_' + 'a'.repeat(64);
sqlite
  .prepare('INSERT INTO mcp_tokens(id,user_id,token_hash,name) VALUES(?,?,?,?)')
  .run('legacy-unverified', '123', await hash(legacyToken), 'Old integration');
sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE user_id=?').run('123');
assert.equal((await read()).status, 403);
assert.equal(
  (
    await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + legacyToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
  ).status,
  401,
);

console.log(
  'Verified account attachment, ownership binding, streaming size limit and cross-origin rejection passed.',
);

// Legacy browser links move to the canonical domain; credential APIs never redirect.
const canonicalEnv = { ...env, PUBLIC_URL: 'https://daymerit.io' };
const { default: productionWorker } = await import('../src/server/worker.js');
const legacy = await productionWorker.fetch(
  new Request('https://ritm.werreour.io/?date=2026-12-05&screen=rubric'),
  canonicalEnv,
);
assert.equal(legacy.status, 308);
assert.equal(legacy.headers.get('Location'), 'https://daymerit.io/?date=2026-12-05&screen=rubric');
const legacyApi = await productionWorker.fetch(
  new Request('https://ritm.werreour.io/api/profile'),
  canonicalEnv,
);
assert.equal(legacyApi.status, 401);
assert.equal(legacyApi.headers.get('Location'), null);

sqlite.close();
