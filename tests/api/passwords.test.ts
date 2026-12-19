import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { afterAll, describe, test } from 'vitest';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import { decoySalt, wrapClientHash } from '../../src/server/core/passwords.js';
import { fixture, tokenFrom, sqlRow } from '../support.js';

describe('password KDF, pepper wrapping, and proof protocol', () => {
  const { env, fetch, emails, sqlite, resetRateLimits } = fixture();

  afterAll(() => {
    sqlite.close();
  });

  const post = (path: string, data: unknown) =>
    fetch(`https://ritm.test${path}`, {
      method: 'POST',
      headers: { Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

  test('matches PBKDF2 vector, wraps proofs with server pepper, and derives deterministic decoy salts', async () => {
    const salt = '00112233445566778899aabbccddeeff';
    const proof = await deriveClientHash('test-password-123', salt);
    assert.equal(
      proof,
      pbkdf2Sync('test-password-123', Buffer.from(salt, 'hex'), 600000, 32, 'sha256').toString(
        'hex',
      ),
    );
    assert.notEqual(proof, await deriveClientHash('other-password-123', salt));
    assert.notEqual(await wrapClientHash(env, proof), proof);
    assert.notEqual(
      await wrapClientHash(env, proof),
      await wrapClientHash(
        { ...env, PASSWORD_PEPPER: 'another-pepper-never-use-for-real-accounts' },
        proof,
      ),
    );
    await assert.rejects(wrapClientHash({ ...env, PASSWORD_PEPPER: '' }, proof));
    assert.equal((await decoySalt(env, 'missing@example.test')).length, 32);
    assert.equal(
      await decoySalt(env, 'missing@example.test'),
      await decoySalt(env, 'missing@example.test'),
    );
  });

  test('enforces client proof registration, rejects raw passwords and DB verifier replays, and protects unverified completion', async () => {
    await post('/api/auth/register', { email: 'proof@example.test' });
    const token = tokenFrom(emails[0]!.text);
    const info = await expectReply(await post('/api/auth/email/inspect', { token }), replies.salt);
    const clientHash = await deriveClientHash('test-password-123', info.salt);
    for (const termsAccepted of [undefined, false, 'true']) {
      assert.equal(
        (await post('/api/auth/email/complete', { token, clientHash, termsAccepted })).status,
        400,
      );
    }
    assert.equal(sqlite.prepare('SELECT * FROM users').get(), undefined);
    assert.equal(
      (await post('/api/auth/email/complete', { token, clientHash, termsAccepted: true })).status,
      200,
    );
    assert.equal(sqlite.prepare('SELECT terms_accepted FROM users').get()?.terms_accepted, 1);
    const stored = sqlRow(sqlite.prepare('SELECT * FROM account_emails').get());
    assert.notEqual(stored.password_hash, clientHash);
    assert.equal(
      (await post('/api/auth/login', { email: 'proof@example.test', clientHash })).status,
      200,
    );
    assert.equal(
      (
        await post('/api/auth/login', {
          email: 'proof@example.test',
          password: 'test-password-123',
        })
      ).status,
      400,
      'Raw passwords rejected',
    );
    assert.equal(
      (
        await post('/api/auth/login', {
          email: 'proof@example.test',
          clientHash: stored.password_hash,
        })
      ).status,
      401,
      'Database verifier cannot be replayed as a proof',
    );
    const init = await expectReply(
      await post('/api/auth/password-init', { email: 'proof@example.test' }),
      replies.salt,
    );
    const unknown = await expectReply(
      await post('/api/auth/password-init', { email: 'absent@example.test' }),
      replies.salt,
    );
    assert.equal(init.salt, info.salt);
    assert.equal(unknown.salt.length, init.salt.length);
    assert.deepEqual(Object.keys(init), Object.keys(unknown));

    // A current-format unverified account must still prove its existing password.
    sqlite.prepare('UPDATE account_emails SET verified_at=NULL').run();
    assert.equal(
      (await post('/api/auth/login', { email: 'proof@example.test', clientHash })).status,
      403,
    );
    resetRateLimits();
    await post('/api/auth/resend', { email: 'proof@example.test' });
    const verify = tokenFrom(emails.at(-1)!.text);
    const verifyInfo = await expectReply(
      await post('/api/auth/email/inspect', { token: verify }),
      replies.salt,
    );
    assert.equal(verifyInfo.salt, info.salt);
    assert.equal(
      (await post('/api/auth/email/complete', { token: verify, clientHash: '0'.repeat(64) }))
        .status,
      401,
    );
    assert.equal(
      (await post('/api/auth/email/complete', { token: verify, clientHash })).status,
      200,
    );
  });
});
