import type { Env } from '../../src/server/core/types.js';
import { transitionHandlers } from '../../scripts/release/transition/runtime.js';
import { fixture } from '../support.js';
import { readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, vi } from 'vitest';
import {
  duringUpgrade,
  enterPrevious,
  lastMigration,
} from '../../scripts/release/transition/gate.js';
import {
  cutoverSql,
  conversionError,
  transitionState,
  whenIdle,
  UpgradeInProgress,
} from '../../scripts/release/transition/cutover.js';
import { bindTestDatabase } from '../database.js';
import { migrate } from '../helpers/migrations.js';

test('cutover cannot cross a running legacy request and cannot expose an intermediate schema', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, '', '0040');
    db.exec(
      "CREATE TABLE d1_migrations(name TEXT UNIQUE); INSERT INTO d1_migrations VALUES('0034_discord.sql'),('0039_expand_calendar.sql');",
    );
    db.exec(`INSERT INTO users(id) VALUES('survivor');
    INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id,target_user_id)
      VALUES('cookie','approval','approved',99,9999999999,1,1,'{}','survivor','adopted');
    INSERT INTO email_challenges(hash,purpose,email,user_id,language,expires_at,created_at)
      VALUES('reset','reset','invalid@example.test','adopted','en',99,1);
    INSERT INTO whatsapp_messages(sequence,digest) VALUES(5,'settled'),(6,'unclaimed'),(8,'detached');
    INSERT INTO scoring_work(sequence,update_id,generation,wake_after,created_at,completed_at) VALUES(88,-8,'production',1,1,1);
    INSERT INTO telegram_deliveries(update_id,status,lease_until,updated_at)
      VALUES(-5,'done',unixepoch()+180,unixepoch()),(-8,'processing',1,1);`);
    const { DB } = bindTestDatabase(db);
    const sql = cutoverSql('migrations');
    function attempt(extra = '') {
      db.exec('BEGIN');
      try {
        db.exec(sql + extra);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    const old = async () => {
      assert.throws(() => attempt(), /CHECK constraint failed: upgrade_in_progress/);
      db.exec("INSERT INTO users(id) VALUES('412');");
      return 'old';
    };
    const current = async () => 'current';
    assert.equal(await duringUpgrade(DB, old, current), 'old');
    db.exec(`INSERT INTO mail_jobs(id,kind,email,generation,language,created_at,expires_at)
      VALUES('legacy','reset','reset@example.test','production','en',unixepoch(),unixepoch()+60);`);
    assert.throws(() => attempt(), /CHECK constraint/);
    db.exec("DELETE FROM mail_jobs WHERE id='legacy';");
    assert.throws(() => attempt('INSERT INTO missing_table VALUES(1);'), /missing_table/);
    assert.equal(db.prepare('SELECT count(*) n FROM d1_migrations').get()?.n, 2);
    assert.ok(db.prepare("SELECT calendar_format FROM users WHERE id='412'").get());
    db.exec(`INSERT INTO whatsapp_messages(sequence,digest) VALUES(7,'interrupted');
    INSERT INTO telegram_deliveries(update_id,status,lease_until,updated_at) VALUES(-7,'processing',1,1);`);
    assert.throws(() => attempt(), /CHECK constraint/);
    assert.ok(db.prepare("SELECT hash FROM email_challenges WHERE hash='reset'").get());
    db.exec("UPDATE telegram_deliveries SET status='done' WHERE update_id=-7;");
    attempt();
    assert.ok(
      db.prepare("SELECT cookie_hash FROM browser_sessions WHERE cookie_hash='cookie'").get(),
    );
    assert.equal(
      db.prepare("SELECT request_hash FROM auth_requests WHERE request_hash='approval'").get(),
      undefined,
    );
    assert.equal(
      db.prepare("SELECT hash FROM email_challenges WHERE hash='reset'").get(),
      undefined,
    );
    assert.equal(
      db
        .prepare(
          "SELECT lease_until FROM messenger_deliveries WHERE external_key='settled' AND status='done'",
        )
        .get()?.lease_until,
      0,
    );
    assert.equal(
      db.prepare("SELECT id FROM messenger_deliveries WHERE external_key='unclaimed'").get(),
      undefined,
    );
    assert.equal(await duringUpgrade(DB, old, current), 'current');
    assert.ok(db.prepare("SELECT id FROM users WHERE replay_scope='412'").get());
    assert.equal(db.prepare('SELECT count(*) n FROM d1_migrations').get()?.n, 14);
    assert.equal(db.prepare('SELECT count(*) n FROM request_limits').get()?.n, 0);
    assert.equal(
      db.prepare("SELECT status FROM messenger_deliveries WHERE external_key='detached'").get()
        ?.status,
      'failed',
    );
    assert.equal(
      db.prepare("SELECT seq FROM sqlite_sequence WHERE name='scoring_work'").get()?.seq,
      88,
    );
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});
test('a partial legacy conversion cannot bypass readiness by retrying', () => {
  const history = readdirSync('migrations').filter((name) => name.endsWith('.sql'));
  const old = history.filter((name) => name < '0040');
  assert.equal(transitionState(old), 'previous');
  assert.throws(
    () => transitionState([...old, '0040_calendar_projections.sql']),
    /Partial conversion/,
  );
  assert.throws(() => transitionState([...old, '0050_utc_milliseconds.sql']), /Partial conversion/);
  assert.throws(() => transitionState([...old, lastMigration]), /Partial conversion/);
  assert.throws(
    () => transitionState(history.filter((name) => !name.startsWith('0046_'))),
    /Partial conversion/,
  );
  assert.equal(transitionState(history), 'current');
});

test('legacy asset canonicalization keeps the old public URL until conversion', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec('CREATE TABLE d1_migrations(name TEXT UNIQUE)');
  const pending: Promise<unknown>[] = [];
  const handler = {
    fetch: async (request: Request, bindings: Env) => bindings.ASSETS.fetch(request),
    async queue() {},
    async scheduled() {},
  };
  const worker = transitionHandlers(handler, handler, 'sha');
  const ctx = {
    waitUntil(task: Promise<unknown>) {
      pending.push(task);
    },
    passThroughOnException() {},
    props: {},
  };
  const origin = 'https://app.example.test';
  env.ASSETS = {
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/previous/index.html') {
        return Response.redirect(`${origin}/previous/`, 307);
      }
      if (url.pathname === '/previous/sw-update.html') {
        return new Response(null, {
          status: 307,
          headers: { Location: '/previous/sw-update?v=1' },
        });
      }
      return new Response(url.pathname);
    },
  };
  const get = (path: string) => worker.fetch(new Request(origin + path), env, ctx);
  const writes = () => sqlite.prepare('SELECT total_changes() n').get()?.n;
  const before = writes();
  const index = await get('/index.html');
  assert.equal(index.headers.get('Location'), `${origin}/`);
  const update = await get('/sw-update.html?v=1');
  assert.equal(update.status, 307);
  assert.equal(update.headers.get('Location'), `${origin}/sw-update?v=1`);
  assert.equal(await (await get('/sw-update?v=1')).text(), '/previous/sw-update');
  assert.equal((await get('/version.json')).headers.get('X-Daymerit-Transition'), 'sha');
  assert.equal(await (await get('/app.js')).text(), '/previous/app.js');
  assert.equal(writes(), before);
  const hidden = [
    '/..%2fversion.json',
    '/%5c..%5csw.js',
    '/previous',
    '/previous/sw-update',
    '/%70revious',
    '/previous%2Findex.html',
    '//previous/',
    '/%2e%2fprevious/index.html',
    '/%2e%5cprevious/sw.js',
    '/a%2f..%2fprevious',
    '/x%3f%2f..%2fprevious%2findex.html',
    '/x%23%2f..%2fprevious%2findex.html',
  ];
  for (const path of hidden) {
    assert.equal((await get(path)).status, 404, path);
  }
  await Promise.all(pending);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM request_limits').get()?.n, 0);
  sqlite.prepare('INSERT INTO d1_migrations VALUES(?)').run(lastMigration);
  for (const path of hidden) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal(await (await get('/sw-update')).text(), '/sw-update');
});

test('dynamic HTTP work uses a short lease and renews while deferred tasks run', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec('CREATE TABLE d1_migrations(name TEXT UNIQUE)');
  vi.useFakeTimers();
  try {
    const release = await enterPrevious(env.DB, 'http');
    assert.ok(release);
    const remaining = () =>
      Number(
        sqlite
          .prepare(
            "SELECT reset_at-unixepoch() AS ttl FROM request_limits WHERE key GLOB 'upgrade-flight:*'",
          )
          .get()?.ttl,
      );
    assert.ok(remaining() > 55 && remaining() <= 60);
    sqlite.exec(
      "UPDATE request_limits SET reset_at=unixepoch()+10 WHERE key GLOB 'upgrade-flight:*'",
    );
    await vi.advanceTimersByTimeAsync(15000);
    assert.ok(remaining() > 55 && remaining() <= 60);
    await release();
  } finally {
    vi.useRealTimers();
  }
});

test('legacy work renews a bounded lease until completion', async ({ onTestFinished }) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  sqlite.exec('CREATE TABLE d1_migrations(name TEXT UNIQUE)');
  vi.useFakeTimers();
  try {
    await duringUpgrade(
      env.DB,
      async () => {
        const remaining = () =>
          Number(
            sqlite
              .prepare(
                "SELECT reset_at-unixepoch() AS ttl FROM request_limits WHERE key GLOB 'upgrade-flight:*'",
              )
              .get()?.ttl,
          );
        assert.ok(remaining() > 1100 && remaining() <= 1200);
        sqlite.exec(
          "UPDATE request_limits SET reset_at=unixepoch()+10 WHERE key GLOB 'upgrade-flight:*'",
        );
        await vi.advanceTimersByTimeAsync(300000);
        assert.ok(remaining() > 1100);
      },
      async () => assert.fail('wrong generation'),
    );
    assert.equal(vi.getTimerCount(), 0);
  } finally {
    vi.useRealTimers();
  }
});

test('only explicit quiescence failures can retry a conversion', async () => {
  vi.useFakeTimers();
  try {
    let attempts = 0;
    const conversion = whenIdle(async () => {
      attempts++;
      if (attempts < 3) {
        throw new UpgradeInProgress();
      }
      return 'done';
    });
    await vi.runAllTimersAsync();
    assert.equal(await conversion, 'done');
    assert.equal(attempts, 3);
    await assert.rejects(
      whenIdle(async () => {
        attempts++;
        throw Error('timeout');
      }),
      /timeout/,
    );
    assert.equal(attempts, 4);
    const busy = whenIdle(async () => {
      attempts++;
      throw new UpgradeInProgress();
    });
    const rejected = assert.rejects(busy, UpgradeInProgress);
    await vi.runAllTimersAsync();
    await rejected;
    assert.equal(attempts, 10);
  } finally {
    vi.useRealTimers();
  }
});

for (const kind of ['authorization code', 'shortcut lock']) {
  test(`conversion removes only orphaned legacy ${kind} records`, () => {
    const db = new DatabaseSync(':memory:');
    try {
      migrate(db, '', '0040');
      db.exec(`CREATE TABLE d1_migrations(name TEXT UNIQUE);
        INSERT INTO users(id) VALUES('412'),('413');
        INSERT INTO request_limits VALUES('separate-counter',1,4200000000);`);
      if (kind === 'authorization code') {
        db.exec(`INSERT INTO oauth_codes(hash,user_id,client_id,redirect_uri,challenge,scope,resource,expires_at,used)
         SELECT id,id,'client','https://example.test/','proof','calendar:read','mcp',4200000000,id='413' FROM users;`);
      } else {
        db.exec(
          "INSERT INTO request_limits SELECT 'shortcut-inflight:'||id,1,4200000000 FROM users",
        );
      }
      db.exec("DELETE FROM users WHERE id='413'");
      db.exec(cutoverSql('migrations'));
      const id = db.prepare("SELECT id FROM users WHERE replay_scope='412'").get()?.id;
      assert.ok(typeof id === 'string');
      if (kind === 'authorization code') {
        assert.equal(db.prepare('SELECT count(*) n FROM oauth_codes').get()?.n, 1);
        assert.equal(
          db.prepare("SELECT user_id FROM oauth_codes WHERE hash='412' AND used=0").get()?.user_id,
          id,
        );
      } else {
        assert.equal(db.prepare('SELECT count(*) n FROM request_limits').get()?.n, 2);
        assert.ok(
          db
            .prepare('SELECT 1 FROM request_limits WHERE key=? AND reset_at=4200000000000')
            .get(`shortcut-inflight:${id}`),
        );
      }
      assert.ok(db.prepare("SELECT 1 FROM request_limits WHERE key='separate-counter'").get());
    } finally {
      db.close();
    }
  });
}

test('the first calendar handoff keeps the current guide, events and revision, or stops atomically', ({
  onTestFinished,
}) => {
  const db = new DatabaseSync(':memory:');
  onTestFinished(() => db.close());
  migrate(db, '', '0040');
  db.exec(`CREATE TABLE d1_migrations(name TEXT UNIQUE);
    INSERT INTO users(id) VALUES('412'),('413');
    INSERT INTO user_rubrics(user_id,version,document) SELECT '413',version,document FROM scoring_rubric;
    INSERT INTO migration_state VALUES('legacy_owner','412');
    UPDATE event_revision SET version=25;
    UPDATE scoring_rubric SET version=4,document='{"notes":"first","rules":[]}';
    INSERT INTO user_rubrics(user_id,version,document) VALUES('412',4,'{"notes":"edited","rules":[]}');
    INSERT INTO events(id,date,time,title,points,user_id) VALUES('kept','2026-03-04','12:00','Walk',3,'412');
    INSERT INTO bot_operations(id,arguments,result,created_at)
      VALUES('old','{"userId":"412","name":"add_event"}','{}',datetime('now','-9 days'));
    INSERT INTO bot_turns(id,chat_id,user_id,user_text) VALUES('telegram-99','412','412','unfinished');`);
  const sql = cutoverSql('migrations');
  function blocked(reason: RegExp) {
    db.exec('BEGIN');
    assert.throws(() => db.exec(sql), reason);
    db.exec('ROLLBACK');
    assert.equal(db.prepare('SELECT count(*) n FROM d1_migrations').get()?.n, 0);
    assert.ok(db.prepare('SELECT 1 FROM migration_state').get());
    assert.ok(db.prepare('SELECT 1 FROM bot_operations').get());
  }
  blocked(/incomplete_handoff/);
  db.exec("UPDATE user_rubrics SET version=5 WHERE user_id='412'");
  blocked(/missing_receipt_parent/);
  db.exec(
    'UPDATE bot_turns SET delivered=1; UPDATE bot_operations SET created_at=CURRENT_TIMESTAMP',
  );
  blocked(/missing_receipt_parent/);
  db.exec(
    "UPDATE bot_operations SET created_at=datetime('now','-9 days'); INSERT INTO migration_state VALUES('unknown','123')",
  );
  blocked(/unresolved_initial_state/);
  db.exec("DELETE FROM migration_state WHERE name='unknown'");
  db.exec(`BEGIN;${sql};COMMIT;`);
  assert.equal(
    db.prepare("SELECT calendar_revision FROM users WHERE replay_scope='412'").get()
      ?.calendar_revision,
    25,
  );
  const guide = db.prepare(
    'SELECT document FROM user_rubrics r JOIN users u ON u.id=r.user_id WHERE replay_scope=?',
  );
  assert.equal(guide.get('412')?.document, '{"notes":"edited","rules":[]}');
  assert.equal(guide.get('413')?.document, '{"notes":"","rules":[]}');
  assert.equal(db.prepare('SELECT title FROM events').get()?.title, 'Walk');
  assert.equal(db.prepare('SELECT count(*) n FROM bot_turns').get()?.n, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('conversion errors expose only recognized check names', () => {
  const known = conversionError(400, 'CHECK constraint failed: incomplete_handoff sample');
  assert.match(known.message, /incomplete_handoff/);
  assert.doesNotMatch(known.message, /sample/);
  assert.doesNotMatch(conversionError(400, 'sample').message, /sample/);
});
