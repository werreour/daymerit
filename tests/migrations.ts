import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const original = new DatabaseSync(':memory:');
const migrations = readdirSync('migrations')
  .filter((name) => name.endsWith('.sql'))
  .sort();
for (const name of migrations.filter((name) => name < '0010'))
  original.exec(readFileSync('migrations/' + name, 'utf8'));
original.prepare('INSERT INTO users(id) VALUES(?)').run('legacy-email');
original
  .prepare(
    'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at) VALUES(?,?,?,?,?)',
  )
  .run('legacy-email', 'synthetic@example.test', 'hash', 'salt', 1);
original
  .prepare(
    "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata,user_id) VALUES(?,?,'approved',?,?,?,?,?)",
  )
  .run('cookie', 'request', 1, 9999999999, 1, '{}', 'legacy-email');
original
  .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
  .run('kept', '2026-12-01', '10:00', 'Synthetic activity', 3, 'legacy-email');
for (const name of migrations.filter((name) => name >= '0010'))
  original.exec(readFileSync('migrations/' + name, 'utf8'));
assert.equal(
  original.prepare('SELECT auth_method FROM browser_sessions').get()?.auth_method,
  'email',
);
assert.equal(original.prepare('SELECT verified_at FROM account_emails').get()?.verified_at, null);
assert.equal(original.prepare('SELECT title FROM events').get()?.title, 'Synthetic activity');
const directory = mkdtempSync(join(tmpdir(), 'daymerit-backup-'));
try {
  const path = join(directory, 'backup.sqlite');
  await backup(original, path);
  const restored = new DatabaseSync(path);
  assert.equal(
    restored.prepare('SELECT user_id FROM events WHERE id=?').get('kept')?.user_id,
    'legacy-email',
  );
  assert.equal(
    restored.prepare('SELECT email FROM account_emails').get()?.email,
    'synthetic@example.test',
  );
  restored.close();
} finally {
  original.close();
  rmSync(directory, { recursive: true, force: true });
}
console.log(
  'Additive migration preserves existing records and marks password sessions correctly; synthetic SQLite backup/restore passed.',
);
