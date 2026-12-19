import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { createHarness } from '../auth-harness.js';
import { cookie, sqlRow, tokenFrom, type RequestOptions } from '../support.js';

describe('email verification, recovery, and delivery failure', () => {
  let harness: ReturnType<typeof createHarness>;
  const origin = 'https://ritm.test';

  beforeEach(() => {
    harness = createHarness();
  });
  afterEach(() => {
    harness.sqlite.close();
  });

  const request = (path: string, options: RequestOptions = {}) =>
    harness.request(path, { method: 'POST', ...options });

  const send = (email: string) =>
    request('/api/auth/register', { data: { email, language: 'en' } });

  test('verifies registration ownership, rejects GET scanner/replay, and revokes sessions and grants on recovery', async () => {
    const { sqlite, emails, resetRateLimits } = harness;
    assert.equal((await send('first@example.test')).status, 202);
    assert.equal(
      sqlite.prepare('SELECT * FROM users').all().length,
      0,
      'No account before verification',
    );
    const token = tokenFrom(emails[0]?.text || '');
    assert.notEqual(sqlRow(sqlite.prepare('SELECT hash FROM email_challenges').get()).hash, token);
    assert.equal(
      (await request('/api/auth/email/complete', { method: 'GET' })).status,
      405,
      'Scanner GET cannot consume token',
    );
    assert.equal((await request('/api/auth/email/inspect', { data: { token } })).status, 200);
    assert.equal((await send('first@example.test')).status, 429, 'Resend cooldown');
    const finish = await request('/api/auth/email/complete', {
      data: { token, password: 'safe-demo-password-123' },
    });
    assert.equal(finish.status, 200, await finish.clone().text());
    const session = cookie(finish);
    const profile = (await expectReply(finish, replies.signedIn)).user;
    assert.equal(profile.emailVerified, true);
    assert.equal(
      (
        await request('/api/auth/email/complete', {
          data: { token, password: 'safe-demo-password-123' },
        })
      ).status,
      410,
      'Single use',
    );
    assert.equal((await request('/api/events', { method: 'GET', cookie: session })).status, 200);

    // Recovery revokes sessions, bearer grants, pending OAuth codes and pending authorization codes.
    resetRateLimits();
    const createdAt = Date.now();
    sqlite
      .prepare('INSERT INTO oauth_clients(id,name,redirect_uris,created_at) VALUES(?,?,?,?)')
      .run('client', 'Client', '[]', createdAt);
    sqlite
      .prepare(
        'INSERT INTO oauth_grants(id,user_id,client_id,scope,resource,created_at) VALUES(?,?,?,?,?,?)',
      )
      .run('grant', profile.id, 'client', 'calendar:read', `${origin}/mcp`, createdAt);
    assert.equal(
      (await request('/api/auth/forgot-password', { data: { email: 'first@example.test' } }))
        .status,
      202,
    );
    const reset = tokenFrom(emails.at(-1)?.text || '');
    const resetResult = await request('/api/auth/email/complete', {
      data: { token: reset, password: 'a-new-password-456' },
    });
    assert.equal(resetResult.status, 200);
    assert.equal((await request('/api/events', { method: 'GET', cookie: session })).status, 401);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT revoked FROM oauth_grants WHERE id=?').get('grant')).revoked,
      1,
    );
    assert.equal(
      (
        await request('/api/auth/email/complete', {
          data: { token: reset, password: 'a-new-password-456' },
        })
      ).status,
      410,
    );

    resetRateLimits();
    const count = emails.length;
    assert.equal(
      (await request('/api/auth/forgot-password', { data: { email: 'unknown@example.test' } }))
        .status,
      202,
    );
    assert.equal(emails.length, count, 'Unknown recovery emits no email');
    assert.equal(
      (await request('/api/auth/email-preview', { method: 'GET' })).status,
      404,
      'Preview disabled on public origin',
    );
  });

  test('rejects expired tokens, localizes verification, and rolls back on delivery failure', async () => {
    const { env, sqlite, emails, resetRateLimits } = harness;
    resetRateLimits();
    await send('expired@example.test');
    const expired = tokenFrom(emails.at(-1)?.text || '');
    sqlite
      .prepare('UPDATE email_challenges SET expires_at=0 WHERE hash=?')
      .run(await hash(expired));
    assert.equal(
      (
        await request('/api/auth/email/complete', {
          data: { token: expired, password: 'safe-demo-password-123' },
        })
      ).status,
      410,
    );

    resetRateLimits();
    await request('/api/auth/resend', {
      data: { email: 'localized@example.test', language: 'de' },
    });
    assert.ok(emails.at(-1)?.text.includes('Bestätige'));

    // Delivery failure leaves no usable token or account.
    resetRateLimits();
    env.resendFetch = async () => {
      throw Error('Provider failed');
    };
    assert.equal((await send('failed@example.test')).status, 503);
    assert.equal(
      sqlite.prepare('SELECT * FROM email_challenges WHERE email=?').all('failed@example.test')
        .length,
      0,
    );
  });
});
