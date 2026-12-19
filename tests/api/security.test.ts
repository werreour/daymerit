import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { readBody } from '../../src/server/http/responses.js';
import { createMemoryRateLimit } from '../server/rate-limit.js';
import { readAssetHeaders } from '../server/asset-headers.js';
import { ensureUser } from '../helpers/accounts.js';
import { passwordRequest, cookie, fixture, tokenFrom, issueTestMcpAccess } from '../support.js';

describe('security headers, body limits, session binding, snapshot pagination, and verification gates', () => {
  const { env, fetch, sqlite, emails } = fixture();
  const origin = 'https://ritm.test';

  afterAll(() => {
    sqlite.close();
  });

  test('enforces memory rate limits, static asset headers, UTF-8 strict JSON, and streaming body limits', async () => {
    const burst = createMemoryRateLimit(5, 60, () => 1);
    assert.deepEqual(await burst.limit({ key: 'preview', delta: 6 }), { success: false });
    assert.deepEqual(await burst.limit({ key: 'preview', delta: 4 }), { success: true });
    assert.deepEqual(await burst.limit({ key: 'preview', delta: 2 }), { success: false });
    assert.deepEqual(await burst.limit({ key: 'preview', delta: 1 }), { success: true });
    assert.equal(readAssetHeaders()['X-Frame-Options'], 'DENY');
    const csp = readAssetHeaders()['Content-Security-Policy'] ?? '';
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /(?:^|;\s*)media-src 'self' blob:(?:;|$)/);

    await assert.rejects(
      readBody(
        new Request('https://daymerit.test/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
        }),
      ),
      /Invalid JSON/,
      'Malformed UTF-8 must not be silently replaced before JSON validation',
    );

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
  });

  test('enforces verified email attachment, CSRF origin checks, keyset/snapshot pagination, verification revocation, and removed manual tokens', async () => {
    await ensureUser(env, '123');
    sqlite.exec("UPDATE users SET terms_accepted=1 WHERE id='123'");
    const secret = 'c'.repeat(43);
    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash,expires_at,created_at,approved_at,user_id,auth_method) VALUES(?,?,?,?,?,'telegram')`,
      )
      .run(await hash(secret), now + 3600_000, now, now, '123');
    const request = async (path: string, data: unknown, session = `ritm_browser=${secret}`) =>
      fetch(origin + path, {
        method: 'POST',
        headers: { Origin: origin, Cookie: session, 'Content-Type': 'application/json' },
        body: JSON.stringify(await passwordRequest(env, path, data)),
      });

    const added = await request('/api/account/email', {
      email: 'attach@example.test',
      language: 'en',
    });
    assert.equal(added.status, 202);
    assert.equal(
      sqlite.prepare('SELECT * FROM account_emails').all().length,
      0,
      'Unverified email never attached',
    );
    const token = tokenFrom(emails[0]?.text || '');
    assert.equal(
      (await request('/api/auth/email/complete', { token, password: 'safe-password-123' }, ''))
        .status,
      401,
      'Another browser cannot attach email',
    );
    const complete = await request('/api/auth/email/complete', {
      token,
      password: 'safe-password-123',
    });
    assert.equal(complete.status, 200);
    assert.equal(
      (await request('/api/account/email', { email: 'replace@example.test' }, cookie(complete)))
        .status,
      409,
    );
    assert.equal(
      (
        await fetch(`${origin}/api/profile`, {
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

    for (let i = 0; i < 55; i++) {
      sqlite
        .prepare(
          'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(`page-${i}`, '2026-12-01', '10:00', `Synthetic ${i}`, 1, '', '', '123');
    }
    const read = (query = '') =>
      fetch(`${origin}/api/events${query}`, { headers: { Cookie: cookie(complete) } });
    const currentPage = await read();
    const currentTag = currentPage.headers.get('ETag');
    assert.ok(currentTag);
    const stalePinned = await fetch(`${origin}/api/events?snapshot=1`, {
      headers: { Cookie: cookie(complete), 'If-None-Match': currentTag },
    });
    assert.equal(
      stalePinned.status,
      409,
      'A stale explicit snapshot cannot be bypassed with a current ETag',
    );
    const first = await expectReply(await read(), replies.events);
    assert.equal(first.events.length, 50);
    const nextCursor = first.nextCursor;
    assert.equal(typeof nextCursor, 'string');
    assert.ok(nextCursor && nextCursor.length > 0);
    assert.equal((await read('?cursor=50&snapshot=1')).status, 400, 'Numeric cursors are rejected');
    assert.equal(
      (await read(`?cursor=${encodeURIComponent(nextCursor)}`)).status,
      400,
      'Cursor continuation requires snapshot',
    );
    const second = await expectReply(
      await read(`?cursor=${encodeURIComponent(nextCursor)}&snapshot=${String(first.snapshot)}`),
      replies.events,
    );
    assert.equal(second.events.length, 5);
    assert.equal(second.nextCursor, null);
    sqlite.prepare('UPDATE events SET points=2 WHERE id=?').run('page-0');
    assert.equal(
      (await read(`?cursor=${encodeURIComponent(nextCursor)}&snapshot=${String(first.snapshot)}`))
        .status,
      409,
      'Concurrent changes invalidate the remaining pages',
    );

    // A valid OAuth grant cannot bypass a later email-verification requirement.
    const { token: accessToken } = await issueTestMcpAccess(env, '123');
    sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE user_id=?').run('123');
    assert.equal((await read()).status, 403);
    const unverifiedUpdate = await fetch(`${origin}/api/profile`, {
      method: 'PATCH',
      headers: { Origin: origin, Cookie: cookie(complete), 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'ja' }),
    });
    assert.equal(
      unverifiedUpdate.status,
      403,
      'Unverified email sessions cannot change profile preferences',
    );
    assert.equal(
      (
        await fetch(`${origin}/mcp`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        })
      ).status,
      401,
    );

    // Removed manual-token endpoints must remain unavailable.
    sqlite.prepare('UPDATE account_emails SET verified_at=? WHERE user_id=?').run(now, '123');
    assert.equal(
      (
        await fetch(`${origin}/api/mcp/tokens`, {
          method: 'POST',
          headers: {
            Origin: origin,
            Cookie: cookie(complete),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'Obsolete' }),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${origin}/api/mcp/tokens`, {
          method: 'POST',
          headers: {
            Origin: origin,
            Authorization: `Bearer ${'obsolete-operator-key-'.repeat(2)}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'Obsolete' }),
        })
      ).status,
      401,
    );
  });
});
