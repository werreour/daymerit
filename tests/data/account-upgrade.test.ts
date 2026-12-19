import assert from 'node:assert/strict';
import { migrate } from '../helpers/migrations.js';
import { DatabaseSync } from 'node:sqlite';
import { test, vi } from 'vitest';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { ensureUser } from '../helpers/accounts.js';
import { fixture } from '../support.js';

test('registration never adopts an unrelated numeric account or a colliding UUID', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  await ensureUser(env, '123');
  const first = await acceptBotRegistration(env, '123');
  assert.match(first.id, /^acct_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.equal((await acceptBotRegistration(env, '123')).id, first.id);
  const uuid = '00000000-0000-4000-8000-000000000001';
  await ensureUser(env, `acct_${uuid}`);
  const random = vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(uuid);
  try {
    await assert.rejects(acceptBotRegistration(env, '456'), /UNIQUE/);
  } finally {
    random.mockRestore();
  }
  assert.equal(sqlite.prepare('SELECT count(*) n FROM linked_accounts').get()?.n, 1);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM users').get()?.n, 3);
});

test('retirement resets only the untouched guide and refuses unsupported credentials', ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0043');
  db.exec(`INSERT INTO users(id) VALUES('seed'),('edited'),('custom');
 INSERT INTO user_rubrics(user_id,document,version) SELECT users.id,scoring_rubric.document,CASE WHEN users.id='edited' THEN 2 ELSE 1 END FROM users CROSS JOIN scoring_rubric;
 UPDATE user_rubrics SET document='{"notes":"keep","rules":[]}' WHERE user_id='custom';`);
  const guide = (id: string) =>
    db.prepare('SELECT document FROM user_rubrics WHERE user_id=?').get(id)?.document;
  const edited = guide('edited');
  migrate(db, '0043', '0044');
  assert.equal(guide('edited'), edited);
  assert.equal(guide('seed'), '{"notes":"","rules":[]}');
  assert.equal(guide('custom'), '{"notes":"keep","rules":[]}');
  db.exec(`INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,password_scheme)
 VALUES('seed','fixture@example.test','hash','salt',0,'legacy-scrypt'); SAVEPOINT check_password;`);
  assert.throws(() => migrate(db, '0044', '0045'), /CHECK constraint/);
  db.exec(
    "ROLLBACK TO check_password; RELEASE check_password; UPDATE account_emails SET password_scheme='pbkdf2-hmac-v1'",
  );
  migrate(db, '0044', '0045');
  assert.equal(db.prepare('SELECT verified_at FROM account_emails').get()?.verified_at, null);
});
