import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, test } from 'vitest';

describe('additive SQLite migrations and backup/restore', () => {
  const handles: DatabaseSync[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (handles.length) {
      handles.pop()?.close();
    }
    while (tempDirs.length) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  test('0032 through 0034 preserve usage and settings for all messenger channels', async () => {
    const db = new DatabaseSync(':memory:');
    handles.push(db);
    db.exec('PRAGMA foreign_keys=ON');
    for (const name of readdirSync('migrations')
      .filter((name) => name.endsWith('.sql') && name < '0032')
      .sort()) {
      db.exec(await readFile(`migrations/${name}`, 'utf8'));
    }
    db.exec(
      "INSERT INTO users(id,language) VALUES('sample','en'); INSERT INTO daily_usage(user_id,channel,did_read,additions,usd_ticks) VALUES('sample','telegram',1,5,7)",
    );
    db.exec(await readFile('migrations/0032_whatsapp.sql', 'utf8'));
    db.exec("INSERT INTO daily_usage(user_id,channel,additions) VALUES('sample','whatsapp',2)");
    assert.equal(
      db.prepare("SELECT voice_language FROM users WHERE id='sample'").get()?.voice_language,
      null,
    );
    assert.deepEqual(
      db
        .prepare(
          "SELECT channel,additions,usd_ticks FROM daily_usage WHERE user_id='sample' ORDER BY channel",
        )
        .all()
        .map((row) => [row.channel, row.additions, row.usd_ticks]),
      [
        ['telegram', 5, 7],
        ['whatsapp', 2, 0],
      ],
    );
    db.exec(await readFile('migrations/0033_calendar_format.sql', 'utf8'));
    db.exec(await readFile('migrations/0034_discord.sql', 'utf8'));
    db.exec("INSERT INTO daily_usage(user_id,channel,additions) VALUES('sample','discord',4)");
    assert.deepEqual(
      db
        .prepare(
          "SELECT channel,additions,usd_ticks FROM daily_usage WHERE user_id='sample' ORDER BY channel",
        )
        .all()
        .map((row) => [row.channel, row.additions, row.usd_ticks]),
      [
        ['discord', 4, 0],
        ['telegram', 5, 7],
        ['whatsapp', 2, 0],
      ],
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });

  test('preserves legacy records across migrations 0001..latest, enforces composite PK & triggers, and survives SQLite backup/restore', async () => {
    const original = new DatabaseSync(':memory:');
    handles.push(original);
    const migrations = readdirSync('migrations')
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const name of migrations.filter((name) => name < '0010')) {
      original.exec(await readFile(`migrations/${name}`, 'utf8'));
    }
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

    for (const name of migrations.filter((name) => name >= '0010' && name < '0018')) {
      original.exec(await readFile(`migrations/${name}`, 'utf8'));
    }
    original
      .prepare(
        'INSERT INTO email_challenges(hash,purpose,email,user_id,language,expires_at,created_at,password_salt) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        'pre-0020-challenge',
        'verify',
        'synthetic@example.test',
        'legacy-email',
        'en',
        9999999999,
        1,
        '00112233445566778899aabbccddeeff',
      );
    assert.equal(
      original.prepare('SELECT auth_method FROM browser_sessions').get()?.auth_method,
      'email',
    );
    assert.equal(
      original.prepare('SELECT verified_at FROM account_emails').get()?.verified_at,
      null,
    );
    assert.equal(original.prepare('SELECT title FROM events').get()?.title, 'Synthetic activity');
    const revBefore0018 = original
      .prepare('SELECT version FROM user_revisions WHERE user_id = ?')
      .get('legacy-email')?.version;
    const createdBefore0018 = original
      .prepare('SELECT created_at, updated_at, version FROM events WHERE id = ?')
      .get('kept');

    original.exec(`INSERT INTO browser_sessions(cookie_hash,request_hash,pending_until,expires_at,created_at,metadata,purpose,target_user_id)
      VALUES ('pending','pending-request',500,500,1,'{}','link','legacy-email')`);
    for (const name of migrations.filter((name) => name >= '0018')) {
      original.exec(await readFile(`migrations/${name}`, 'utf8'));
    }
    assert.equal(
      original.prepare("SELECT service FROM users WHERE id='legacy-email'").get()?.service,
      0,
    );
    assert.equal(
      original.prepare("SELECT terms_accepted FROM users WHERE id='legacy-email'").get()
        ?.terms_accepted,
      1,
    );
    assert.equal(original.prepare('SELECT * FROM browser_sessions').get(), undefined);
    assert.ok(
      original
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='trigger' AND name='protect_telegram_link'",
        )
        .get(),
    );
    original.exec("INSERT INTO users(id) VALUES ('temporary')");
    assert.equal(
      original.prepare("SELECT terms_accepted FROM users WHERE id='temporary'").get()
        ?.terms_accepted,
      0,
    );
    original.exec(`INSERT INTO browser_sessions(cookie_hash,request_hash,pending_until,expires_at,created_at,metadata,user_id,status,approved_at)
      VALUES ('temporary','delete-owner',500,500,1,'{}','temporary','approved',1);
      DELETE FROM users WHERE id='temporary';`);
    assert.equal(original.prepare('SELECT * FROM browser_sessions').get(), undefined);
    assert.equal(
      original.prepare('SELECT email FROM account_emails').get()?.email,
      'synthetic@example.test',
    );
    // Migration 0018 rebuilds events with composite PK (user_id, id) without altering rows, revisions, or rollups.
    assert.equal(original.prepare('SELECT title FROM events').get()?.title, 'Synthetic activity');
    assert.deepEqual(
      original
        .prepare('SELECT created_at, updated_at, version FROM events WHERE user_id = ? AND id = ?')
        .get('legacy-email', 'kept'),
      createdBefore0018,
    );
    assert.equal(
      original.prepare('SELECT version FROM user_revisions WHERE user_id = ?').get('legacy-email')
        ?.version,
      revBefore0018,
    );
    assert.deepEqual(
      original
        .prepare('SELECT user_id, date, points, count FROM user_daily_summaries')
        .all()
        .map((row) => ({ ...row })),
      [{ user_id: 'legacy-email', date: '2026-12-01', points: 3, count: 1 }],
    );
    assert.deepEqual(
      original
        .prepare('SELECT user_id, month, points, count FROM user_monthly_summaries')
        .all()
        .map((row) => ({ ...row })),
      [{ user_id: 'legacy-email', month: '2026-12', points: 3, count: 1 }],
    );

    // Post-0018: another user can reuse 'kept' while same-user duplicate fails, and all 9 triggers stay active.
    original
      .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
      .run('kept', '2026-12-01', '11:00', 'Other user same ID', 4, 'other-user');
    assert.throws(() =>
      original
        .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
        .run('kept', '2026-12-01', '12:00', 'Duplicate same user', 2, 'legacy-email'),
    );
    assert.deepEqual(
      original
        .prepare('SELECT user_id, date, points, count FROM user_daily_summaries ORDER BY user_id')
        .all()
        .map((row) => ({ ...row })),
      [
        { user_id: 'legacy-email', date: '2026-12-01', points: 3, count: 1 },
        { user_id: 'other-user', date: '2026-12-01', points: 4, count: 1 },
      ],
    );
    const eventTriggers = original
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'events' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    assert.equal(eventTriggers.length, 9);
    original.prepare('DELETE FROM events WHERE user_id = ? AND id = ?').run('other-user', 'kept');

    // Migration 0020 rebuilds email_challenges to allow 'change_email' while preserving rows and indexes.
    assert.equal(
      original
        .prepare('SELECT purpose FROM email_challenges WHERE hash = ?')
        .get('pre-0020-challenge')?.purpose,
      'verify',
    );
    original
      .prepare(
        'INSERT INTO email_challenges(hash,purpose,email,user_id,language,expires_at,created_at,password_salt) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        'post-0020-change-email',
        'change_email',
        'new@example.test',
        'legacy-email',
        'en',
        9999999999,
        2,
        '00112233445566778899aabbccddeeff',
      );
    assert.throws(() =>
      original
        .prepare(
          'INSERT INTO email_challenges(hash,purpose,email,user_id,language,expires_at,created_at,password_salt) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(
          'invalid-purpose-challenge',
          'unknown_purpose',
          'bad@example.test',
          'legacy-email',
          'en',
          9999999999,
          2,
          '00112233445566778899aabbccddeeff',
        ),
    );
    const challengeIndexes = original
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'email_challenges' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    assert.deepEqual(challengeIndexes, [
      'email_challenges_email',
      'email_challenges_expiry',
      'email_challenges_user',
      'email_challenges_user_active',
    ]);
    const extra0020Indexes = original
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('oauth_tokens_grant', 'bot_operations_user') ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    assert.deepEqual(extra0020Indexes, ['bot_operations_user', 'oauth_tokens_grant']);

    const directory = mkdtempSync(join(tmpdir(), 'daymerit-backup-'));
    tempDirs.push(directory);
    const path = join(directory, 'backup.sqlite');
    await backup(original, path);
    const restored = new DatabaseSync(path);
    handles.push(restored);
    assert.equal(
      restored
        .prepare('SELECT user_id FROM events WHERE user_id=? AND id=?')
        .get('legacy-email', 'kept')?.user_id,
      'legacy-email',
    );
    assert.equal(
      restored.prepare('SELECT email FROM account_emails').get()?.email,
      'synthetic@example.test',
    );
  });
});
