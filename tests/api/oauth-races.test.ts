import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { pkceS256Challenge } from '../../src/server/use-cases/oauth/validation.js';
import { sqlRow } from '../support.js';

import { createHarness } from '../auth-harness.js';
const origin = 'https://ritm.test';
async function approveOAuthCode(
  request: ReturnType<typeof createHarness>['request'],
  sessionCookie: string,
  consentParams: Record<string, string>,
): Promise<string> {
  const consent = await request('/api/oauth/consent', {
    method: 'POST',
    cookie: sessionCookie,
    data: consentParams,
  });
  assert.equal(consent.status, 200);
  const code =
    new URL((await expectReply(consent, replies.redirect)).redirect).searchParams.get('code') ?? '';
  assert.ok(code);
  return code;
}

async function testOAuthRejectsMissingAccountOnCodeAndRefresh(): Promise<void> {
  const { sqlite, request, form, registerEmailAccount } = createHarness();
  try {
    assert.equal((await request('/.well-known/security.txt')).status, 404);
    assert.equal((await request('/.well-known/oauth-authorization-server')).status, 200);

    const { sessionCookie, user } = await registerEmailAccount(
      'oauth-deleted@example.test',
      'oauth-deleted-password-123',
    );
    const registered = await request('/oauth/register', {
      method: 'POST',
      data: {
        client_name: 'Race OAuth Client',
        redirect_uris: ['https://client.test/callback'],
        token_endpoint_auth_method: 'none',
      },
    });
    assert.equal(registered.status, 201);
    const client = await expectReply(registered, replies.oauthClient, 201);
    const verifier = 'v'.repeat(43);
    const pkce = await pkceS256Challenge(verifier);
    const consentParams = {
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      response_type: 'code',
      code_challenge: pkce,
      code_challenge_method: 'S256',
      scope: '   ',
      state: 'oauth-race-state',
      resource: `${origin}/mcp`,
      decision: 'approve',
    };

    const codeForRefresh = await approveOAuthCode(request, sessionCookie, consentParams);
    const codeForDeleted = await approveOAuthCode(request, sessionCookie, consentParams);
    const exchanged = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: codeForRefresh,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(exchanged.status, 200);
    const issuedTokens = await expectReply(exchanged, replies.tokens);
    assert.equal(issuedTokens.scope, 'calendar:read calendar:write');

    const grantsBefore = sqlite.prepare('SELECT id FROM oauth_grants').all().length;
    const tokensBefore = sqlite.prepare('SELECT hash FROM oauth_tokens').all().length;

    sqlite.exec('PRAGMA foreign_keys = OFF');
    sqlite.prepare('DELETE FROM users WHERE id=?').run(user.id);
    sqlite.exec('PRAGMA foreign_keys = ON');

    const codeAttempt = await form('/oauth/token', {
      grant_type: 'authorization_code',
      code: codeForDeleted,
      client_id: client.client_id,
      redirect_uri: 'https://client.test/callback',
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    assert.equal(codeAttempt.status, 400);
    assert.equal((await expectReply(codeAttempt, replies.error, 400)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT id FROM oauth_grants').all().length, grantsBefore);
    const deletedCodeHash = await hash(codeForDeleted);
    assert.equal(
      sqlRow(sqlite.prepare('SELECT used FROM oauth_codes WHERE hash=?').get(deletedCodeHash)).used,
      0,
    );

    const refreshAttempt = await form('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: issuedTokens.refresh_token,
      client_id: client.client_id,
    });
    assert.equal(refreshAttempt.status, 400);
    assert.equal((await expectReply(refreshAttempt, replies.error, 400)).error, 'invalid_grant');
    assert.equal(sqlite.prepare('SELECT hash FROM oauth_tokens').all().length, tokensBefore);
  } finally {
    sqlite.close();
  }
}

describe('authentication concurrency and race regressions', () => {
  test(
    'rejects missing accounts during OAuth authorization code exchange and refresh rotation',
    testOAuthRejectsMissingAccountOnCodeAndRefresh,
  );
});
