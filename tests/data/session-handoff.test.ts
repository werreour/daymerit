import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fixture } from '../support.js';
import { ensureUser } from '../helpers/accounts.js';
import {
  createPendingLoginSession,
  findActiveSessionByCookieHash,
  deleteSessionByCookieHash,
} from '../../src/server/models/sessions.js';

test('polling across a login handoff sees the committed browser and never authenticates a result alone', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  await ensureUser(env, 'a');
  const now = Date.now();
  await createPendingLoginSession(env, {
    cookieHash: 'cookie',
    requestHash: 'request',
    now,
    metadata: '{}',
  });
  const approve = sqlite.prepare(
    "UPDATE auth_requests SET status='approved',approved_at=?,user_id='a',expires_at=? WHERE request_hash='request'",
  );
  assert.equal(sqlite.prepare('SELECT 1 FROM browser_sessions').get(), undefined);
  sqlite.exec(
    "CREATE TRIGGER reject_login BEFORE INSERT ON browser_sessions BEGIN SELECT RAISE(ABORT,'aborted'); END",
  );
  assert.throws(() => approve.run(now, now + 900000), /aborted/);
  assert.equal(sqlite.prepare('SELECT status FROM auth_requests').get()?.status, 'pending');
  sqlite.exec('DROP TRIGGER reject_login');
  const prepare = env.DB.prepare.bind(env.DB);
  let moved = false;
  env.DB.prepare = (query) => {
    if (!moved && query.includes('auth_requests')) {
      moved = true;
      approve.run(now, now + 900000);
    }
    return prepare(query);
  };
  const signed = await findActiveSessionByCookieHash(env, 'cookie', now);
  assert.ok(signed && !('status' in signed));
  assert.equal(signed.user_id, 'a');
  assert.equal(
    sqlite.prepare('SELECT expires_at=pending_until AS short FROM auth_requests').get()?.short,
    1,
  );
  await deleteSessionByCookieHash(env, 'cookie');
  assert.equal(await findActiveSessionByCookieHash(env, 'cookie', now), null);
  assert.equal(sqlite.prepare('SELECT 1 FROM auth_requests').get(), undefined);
});
