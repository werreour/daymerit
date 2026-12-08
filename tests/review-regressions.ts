import { telegramLinkConsent } from '../src/server/bot/language.js';
import { z } from 'zod';
import { createTelegramRuntime } from '../src/server/bot/runtime.js';
import assert from 'node:assert/strict';
import { hash } from '../src/server/auth/session.js';
import { ensureUser } from '../src/server/auth/users.js';
import { fixture, sqlRow, testJson } from './support.js';

const { env, sqlite, fetch } = fixture();
const origin = 'https://ritm.test',
  now = Math.floor(Date.now() / 1000);
const call = (path: string, data?: unknown, cookie?: string, internal = false) =>
  fetch(origin + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...(internal ? { Authorization: 'Bearer ' + env.APP_TOKEN } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
for (const language of ['en', 'zh', 'es', 'fr', 'pt', 'ru', 'de', 'ja', 'it', 'uk'])
  assert.ok(telegramLinkConsent(language, 'owner$&@example.test').includes('owner$&@example.test'));
const emailId = 'acct_populated';
await ensureUser(env, emailId);
sqlite
  .prepare(
    'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at) VALUES(?,?,?,?,?,?)',
  )
  .run(emailId, 'review@example.test', 'hash', 'salt', now, now);
sqlite
  .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
  .run('owned', '2026-12-08', '10:00', 'Existing activity', 5, emailId);
const browser = 'b'.repeat(43),
  cookie = 'ritm_browser=' + browser;
sqlite
  .prepare(
    "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id,auth_method) VALUES(?,?,'approved',?,?,?,?,?,?,'email')",
  )
  .run(await hash(browser), 'email-browser', now + 600, now + 3600, now, now, '{}', emailId);
env.TELEGRAM_BOT_USERNAME = '@TestBot';
const link = await testJson(await call('/api/account/telegram', {}, cookie));
assert.ok(link.botUrl.startsWith('https://t.me/TestBot?'));
const path = '/api/auth/bot/' + link.challenge;
const notices: string[] = [];
const runtime = createTelegramRuntime({
  token: 'mock',
  allowedIds: null,
  api: async (path, data) => {
    const response = await call(path, data, undefined, true);
    if (!response.ok) throw Error(await response.text());
    return z.record(z.string(), z.unknown()).parse(await response.json());
  },
  fetcher: async (_url, init) => {
    if (typeof init?.body === 'string') notices.push(init.body);
    return Response.json({ ok: true, result: {} });
  },
});
await runtime.handle({
  update_id: 1,
  message: {
    chat: { id: 777, type: 'private' },
    from: { id: 777 },
    text: '/start auth_' + link.challenge,
  },
});
assert.ok(
  notices.some(
    (text) =>
      text.includes('review@example.test') && text.includes('password access your calendar'),
  ),
  'Telegram link consent identifies the email receiving access',
);
assert.equal(
  sqlite.prepare("SELECT * FROM users WHERE id='777'").get(),
  undefined,
  'Opening a Telegram approval does not register a new account',
);

assert.equal((await call(path + '/inspect', { userId: '777' }, undefined, true)).status, 200);
const approval = await call(
  path + '/decide',
  { userId: '777', decision: 'approve' },
  undefined,
  true,
);
assert.equal(approval.status, 200, await approval.clone().text());
assert.equal(
  sqlRow(sqlite.prepare("SELECT user_id FROM linked_accounts WHERE provider_id='777'").get())
    .user_id,
  emailId,
);
assert.equal(
  sqlite.prepare("SELECT * FROM users WHERE id='777'").get(),
  undefined,
  'Linking does not create an orphan Telegram account',
);
assert.equal(
  sqlRow(sqlite.prepare("SELECT user_id FROM events WHERE id='owned'").get()).user_id,
  emailId,
);

// Signing in through that linked Telegram identity must retain the canonical account.
const login = await testJson(await call('/api/auth/request', {}));
const loginPath = '/api/auth/bot/' + new URL(login.botUrl).searchParams.get('start')!.slice(5);
await call(loginPath + '/inspect', { userId: '777' }, undefined, true);
assert.equal(
  (await call(loginPath + '/decide', { userId: '777', decision: 'approve' }, undefined, true))
    .status,
  200,
);
assert.equal(sqlite.prepare("SELECT * FROM users WHERE id='777'").get(), undefined);
const denied = await testJson(await call('/api/auth/request', {}));
const denyPath = '/api/auth/bot/' + new URL(denied.botUrl).searchParams.get('start')!.slice(5);
await call(denyPath + '/inspect', { userId: '778' }, undefined, true);
assert.equal(
  (await call(denyPath + '/decide', { userId: '778', decision: 'deny' }, undefined, true)).status,
  200,
);
assert.equal(
  sqlite.prepare("SELECT * FROM users WHERE id='778'").get(),
  undefined,
  'Deny never registers an account',
);
assert.equal((await call('/api/events/%E0%A4%A', undefined, cookie)).status, 400);
sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(emailId);
assert.equal((await call('/api/rubric', undefined, cookie)).status, 404);

// A storage failure must roll back both the one-time claim and token issuance.
const verifier = 'v'.repeat(43),
  code = 'oauth-code';
const challenge = Buffer.from(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
).toString('base64url');
sqlite
  .prepare('INSERT INTO oauth_clients(id,name,redirect_uris,created_at) VALUES(?,?,?,?)')
  .run('client', 'Review', '["https://client.test/callback"]', now);
sqlite
  .prepare(
    'INSERT INTO oauth_codes(hash,user_id,client_id,redirect_uri,challenge,scope,resource,expires_at) VALUES(?,?,?,?,?,?,?,?)',
  )
  .run(
    await hash(code),
    emailId,
    'client',
    'https://client.test/callback',
    challenge,
    'calendar:read',
    origin + '/mcp',
    now + 600,
  );
const form = (data: Record<string, string>) =>
  fetch(origin + '/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data),
  });
const args = {
  grant_type: 'authorization_code',
  code,
  client_id: 'client',
  redirect_uri: 'https://client.test/callback',
  code_verifier: verifier,
};
sqlite.exec(
  "CREATE TRIGGER fail_token BEFORE INSERT ON oauth_tokens BEGIN SELECT RAISE(ABORT,'Synthetic storage failure'); END",
);
assert.equal((await form(args)).status, 500);
assert.equal(sqlRow(sqlite.prepare('SELECT used FROM oauth_codes').get()).used, 0);
assert.equal(sqlite.prepare('SELECT * FROM oauth_grants').all().length, 0);
sqlite.exec('DROP TRIGGER fail_token');
const issued = await form(args);
assert.equal(issued.status, 200, await issued.clone().text());
const tokens = await testJson(issued);
const refresh = {
  grant_type: 'refresh_token',
  refresh_token: tokens.refresh_token,
  client_id: 'client',
};
sqlite.exec(
  "CREATE TRIGGER fail_token BEFORE INSERT ON oauth_tokens BEGIN SELECT RAISE(ABORT,'Synthetic storage failure'); END",
);
assert.equal((await form(refresh)).status, 500);
assert.equal(
  sqlRow(
    sqlite
      .prepare('SELECT used FROM oauth_tokens WHERE hash=?')
      .get(await hash(tokens.refresh_token)),
  ).used,
  0,
);
sqlite.exec('DROP TRIGGER fail_token');
const raced = await Promise.all([form(refresh), form(refresh)]);
assert.deepEqual(raced.map((response) => response.status).sort(), [200, 400]);
assert.equal(sqlRow(sqlite.prepare('SELECT revoked FROM oauth_grants').get()).revoked, 1);
sqlite.close();
console.log(
  'Review regressions passed: populated account linking, canonical identity, denial, malformed URLs, missing guide and atomic OAuth recovery/replay.',
);
