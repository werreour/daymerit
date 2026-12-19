import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import { prepareCalendarExpansion } from '../../scripts/release/schema-upgrade.js';
import { updateUserPreferences } from '../../src/server/models/users.js';
import { Calendar } from '../../src/server/use-cases/calendar.js';
import { ensureUser } from '../helpers/accounts.js';
import { migrate } from '../helpers/migrations.js';
import { fixture } from '../support.js';

test('calendar expansion retires only counters left by removed calendars', async ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0039');
  const prepare = () =>
    prepareCalendarExpansion({
      async execute(sql, params) {
        db.prepare(sql).run(...params);
      },
      async blocked(sql) {
        return !!db.prepare(sql).get();
      },
    });
  db.exec(`INSERT INTO users(id) VALUES('live'),('gone');
    INSERT INTO user_targets VALUES('live','week',12.345);
    INSERT INTO user_revisions VALUES('live',42),('gone',5);
    INSERT INTO events(id,date,time,title,points,user_id)
      VALUES('e','2026-03-10','10:00','Walk',2,'gone');
    DELETE FROM user_revisions WHERE user_id='gone';
    DELETE FROM events WHERE user_id='gone';
    DELETE FROM users WHERE id='gone';`);
  const revisions = () =>
    db
      .prepare('SELECT user_id FROM user_revisions ORDER BY user_id')
      .all()
      .map((row) => row.user_id);
  await assert.rejects(prepare(), /exact hundredths/);
  assert.deepEqual(revisions(), ['gone', 'live']);
  db.exec(`UPDATE user_targets SET points=12.34;
    INSERT INTO user_revisions VALUES('daily',7),('monthly',8);
    INSERT INTO user_daily_summaries VALUES('daily','2026-01-01',3,1);
    INSERT INTO user_monthly_summaries VALUES('monthly','2026-01',4,1);`);
  await prepare();
  await prepare();
  assert.deepEqual(revisions(), ['daily', 'live', 'monthly']);
  db.exec('DELETE FROM user_daily_summaries; DELETE FROM user_monthly_summaries;');
  await prepare();
  migrate(db, '0039', '0040');
  assert.equal(
    db.prepare("SELECT calendar_revision FROM users WHERE id='live'").get()?.calendar_revision,
    42,
  );
  assert.equal(
    db.prepare("SELECT target_hundredths FROM users WHERE id='live'").get()?.target_hundredths,
    1234,
  );
});

test('calendar bridge keeps both generations in sync until retirement', ({ onTestFinished }) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  const migrate = (file: string) => db.exec(readFileSync(`migrations/${file}`, 'utf8'));
  for (const f of readdirSync('migrations')
    .filter((x) => x.endsWith('.sql') && x < '0039')
    .sort()) {
    migrate(f);
  }
  db.exec(`PRAGMA recursive_triggers=ON;
 INSERT INTO users(id,calendar_format) VALUES('a','{"date":"dmy","time":"24h","weekStart":"monday"}');
 INSERT INTO user_targets VALUES('a','day',20);
 INSERT INTO user_revisions VALUES('a',12);
 INSERT INTO events(id,date,time,title,points,user_id) VALUES('first','2024-02-29','09:00','test',2,'a');`);
  migrate('0039_expand_calendar.sql');
  const read = () => ({
    ...db
      .prepare(
        "SELECT date_format,time_format,week_start,calendar_revision,target_period,target_hundredths FROM users WHERE id='a'",
      )
      .get(),
  });
  assert.deepEqual(read(), {
    date_format: 'dmy',
    time_format: '24h',
    week_start: 'monday',
    calendar_revision: 13,
    target_period: 'day',
    target_hundredths: 2000,
  });
  db.exec(`UPDATE users SET calendar_format='{"date":"mdy","time":"12h","weekStart":"sunday"}';
 UPDATE user_targets SET points=8.23;
 UPDATE events SET points=5 WHERE user_id='a';`);
  assert.equal(read().target_hundredths, 823);
  assert.equal(read().date_format, 'mdy');
  assert.equal(read().calendar_revision, 14);
  db.exec("UPDATE users SET date_format='ymd',target_period='week',target_hundredths=8200");
  assert.equal(
    db.prepare("SELECT json_extract(calendar_format,'$.date') d FROM users").get()?.d,
    'ymd',
  );
  assert.equal(db.prepare('SELECT points FROM user_targets').get()?.points, 82);
  db.exec("INSERT INTO users(id) VALUES('b');INSERT INTO user_revisions(user_id) VALUES('b');");
  const expected = read();
  migrate('0040_calendar_projections.sql');
  assert.deepEqual(read(), expected);
  assert.equal(
    db.prepare("SELECT month FROM calendar_months WHERE user_id='a'").get()?.month,
    '2024-02',
  );
  assert.equal(
    db.prepare("SELECT points FROM user_daily_summaries WHERE user_id='a'").get()?.points,
    5,
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('first initialization wins and a target and explicit calendar edit share one update', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  await ensureUser(env, 'a');
  const first = { date: 'dmy', time: '24h', weekStart: 'monday' } as const;
  const other = { date: 'ymd', time: '12h', weekStart: 'sunday' } as const;
  await Promise.all([
    updateUserPreferences(env, 'a', { calendar_format: first, time_zone: 'UTC' }, true),
    updateUserPreferences(env, 'a', { calendar_format: other, time_zone: 'Asia/Tokyo' }, true),
  ]);
  const calendar = new Calendar(env, 'a');
  assert.deepEqual((await calendar.getPreferences()).calendarFormat, first);
  const writes = () => Number(sqlite.prepare('SELECT total_changes() n').get()?.n);
  const start = writes();
  const user = await updateUserPreferences(env, 'a', {
    calendar_format: other,
    target: { period: 'day', points: 12.34 },
  });
  assert.equal(writes() - start, 1);
  assert.equal(user?.target.points, 12.34);
  assert.equal(user?.time_zone, 'UTC');
  assert.deepEqual((await calendar.getPreferences()).calendarFormat, other);
  for (const set of [
    'week_start=NULL',
    "time_format='12'",
    "date_format='bad'",
    'target_period=NULL',
    'target_hundredths=1.5',
    'target_hundredths=10000001',
    'target_hundredths=0',
    'calendar_revision=0',
  ]) {
    assert.throws(() => sqlite.exec(`UPDATE users SET ${set}`), /CHECK/);
  }
});

test('score edits omit ordering columns and a month outlives its last moved day only while occupied', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  await ensureUser(env, 'a');
  const c = new Calendar(env, 'a');
  await c.createActivity({
    id: 'e',
    date: '2024-02-29',
    time: '09:00',
    title: 'work',
    context: '',
    description: '',
    points: 5,
  });
  sqlite.exec(
    "CREATE TRIGGER forbid_sort_key BEFORE UPDATE OF date,time ON events BEGIN SELECT RAISE(ABORT,'rewrote ordering columns'); END;",
  );
  await c.updateActivity({ id: 'e', version: 1, changes: { points: 8 } });
  sqlite.exec('DROP TRIGGER forbid_sort_key');
  await c.updateActivity({ id: 'e', version: 2, changes: { date: '2024-03-01' } });
  assert.deepEqual((await c.readOverview('2024-03')).months, ['2024-03']);
  assert.throws(() => sqlite.exec('UPDATE events SET points=1.5'), /CHECK/);
  assert.throws(() => sqlite.exec('UPDATE events SET version=0'), /CHECK/);
  assert.throws(() => sqlite.exec("DELETE FROM users WHERE id='a'"), /FOREIGN KEY/);
});
