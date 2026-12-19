import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { ensureUser } from '../helpers/accounts.js';
import { fixture, issueTestMcpAccess, sqlRow } from '../support.js';

describe('review regressions', () => {
  const { env, sqlite, fetch } = fixture();
  const origin = 'https://ritm.test';
  const now = Date.now();
  const emailId = 'acct_populated';

  afterAll(() => {
    sqlite.close();
  });

  test('rolls back OAuth code/refresh claims atomically on storage failure, detects refresh replay, and scopes revocation', async () => {
    await ensureUser(env, emailId);
    const verifier = 'v'.repeat(43);
    const code = 'oauth-code';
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
        `${origin}/mcp`,
        now + 600_000,
      );
    const form = (data: Record<string, string>) =>
      fetch(`${origin}/oauth/token`, {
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
    const tokens = await expectReply(issued, replies.tokens);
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

    const revocation = await issueTestMcpAccess(env, emailId);
    const revoke = (clientId?: string) =>
      fetch(`${origin}/oauth/revoke`, {
        method: 'POST',
        body: new URLSearchParams({
          token: revocation.token,
          ...(clientId ? { client_id: clientId } : {}),
        }),
      });
    assert.equal((await revoke('unrelated-client')).status, 200);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT revoked FROM oauth_grants WHERE id=?').get(revocation.id))
        .revoked,
      0,
    );
    assert.equal((await revoke()).status, 200);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT revoked FROM oauth_grants WHERE id=?').get(revocation.id))
        .revoked,
      1,
    );
    assert.equal((await revoke()).status, 200, 'Revocation is idempotent');
  });
});
