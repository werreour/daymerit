import { sweepExpired } from '../../src/server/models/expiry.js';
import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import {
  botLinkState,
  finishBotAction,
  advanceRemoval,
  pendingMerge,
  cancelAction,
} from '../../src/server/models/bot-links.js';
import { BotStore } from '../../src/server/models/bot.js';
import { BOT_TEXT_SEARCH_CANDIDATE_LIMIT } from '../../src/server/models/activity-search.js';
import {
  approveEmptyAccountAdoption,
  canAdoptEmptyAccount,
  deleteAccountEmail,
  deleteMessengerLink,
} from '../../src/server/models/linking.js';
import { findAccessTokenGrant, listAccountConnections } from '../../src/server/models/oauth.js';
import { database as ormDatabase } from '../../src/server/models/orm/client.js';
import { botThreads } from '../../src/server/models/orm/schema.js';
import { reserveD1Limits } from '../../src/server/models/rate-limits.js';
import {
  createApprovedSession,
  deleteAllSessionsForUser,
} from '../../src/server/models/sessions.js';
import { ensureUser } from '../helpers/accounts.js';
import { deleteAccount, profileForUser } from '../../src/server/models/users.js';
import { recoveryStatements } from '../../src/server/use-cases/auth/email-challenges.js';
import { Calendar } from '../../src/server/use-cases/calendar.js';
import {
  calendarMonthRange,
  calendarOverviewSchema,
  decodeEventCursor,
  encodeEventCursor,
  eventsPageSchema,
} from '../../src/shared/calendar-api.js';
import { database as createTestDatabase } from '../database.js';
import worker, {
  createMemoryRateLimits,
  fixture,
  issueBrowserSession,
  issueTestMcpAccess,
  sqlRow,
} from '../support.js';

function explain(sqlite: DatabaseSync, sqlText: string): string[] {
  return sqlite
    .prepare(`EXPLAIN QUERY PLAN ${sqlText}`)
    .all()
    .map((row) => String(sqlRow(row).detail ?? ''));
}

function readTotalChanges(sqlite: DatabaseSync): number {
  return Number(sqlRow(sqlite.prepare('SELECT total_changes() AS total').get()).total);
}

function testSharedContractHelpers(): void {
  assert.deepEqual(calendarMonthRange('2026-12'), { from: '2026-11-30', to: '2027-01-03' });
  assert.deepEqual(calendarMonthRange('2026-08'), { from: '2026-07-27', to: '2026-09-06' });
  assert.deepEqual(calendarMonthRange('2021-02'), { from: '2021-02-01', to: '2021-02-28' });
  assert.deepEqual(calendarMonthRange('0001-01'), { from: '0001-01-01', to: '0001-02-04' });
  assert.deepEqual(calendarMonthRange('9999-12'), { from: '9999-11-29', to: '9999-12-31' });

  const cursor = encodeEventCursor({ date: '2026-12-08', time: '09:30', id: 'evt-1' });
  assert.deepEqual(decodeEventCursor(cursor), { date: '2026-12-08', time: '09:30', id: 'evt-1' });
  for (const invalid of [
    '',
    '0',
    '50',
    '100',
    'a'.repeat(257),
    'not valid base64!',
    btoa('{"d":"2026-12-08","t":"09:30","i":"evt-12"}'),
    btoa('{"d": "2026-12-08", "t": "09:30", "i": "evt-1"}'),
  ]) {
    assert.equal(decodeEventCursor(invalid), null, `Expected invalid cursor: ${invalid}`);
  }
}

async function testSummaryTriggersAndRollback(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'u1');
    await ensureUser(env, 'u2');
    const calendar = new Calendar(env, 'u1');

    const daily = (userId: string) =>
      sqlite
        .prepare(
          'SELECT date, points, count FROM user_daily_summaries WHERE user_id = ? ORDER BY date',
        )
        .all(userId)
        .map((row) => ({ ...row }));
    const monthly = (userId: string) =>
      sqlite
        .prepare('SELECT month FROM calendar_months WHERE user_id = ? ORDER BY month')
        .all(userId)
        .map((row) => ({ ...row }));

    const first = await calendar.createActivity({
      id: 'sum-1',
      date: '2026-12-05',
      time: '09:00',
      title: 'Morning work',
      points: 5,
      context: '',
      description: '',
    });
    const second = await calendar.createActivity({
      id: 'sum-2',
      date: '2026-12-05',
      time: '12:00',
      title: 'Penalty',
      points: -5,
      context: '',
      description: '',
    });
    // Zero-score day must remain present while count > 0.
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 0, count: 2 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Title/context-only edit must NOT touch summary tables (only events + account revision = 2 writes).
    const beforeTitleEdit = readTotalChanges(sqlite);
    const renamed = await calendar.updateActivity({
      id: first.id,
      version: first.version,
      changes: { title: 'Renamed morning work', context: 'Updated context' },
    });
    assert.equal(readTotalChanges(sqlite) - beforeTitleEdit, 2);
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 0, count: 2 }]);

    // Score-only edits skip month membership and the event ordering index.
    const beforeScore = readTotalChanges(sqlite);
    const rescored = await calendar.updateActivity({
      id: renamed.id,
      version: renamed.version,
      changes: { points: 8 },
    });
    assert.equal(readTotalChanges(sqlite) - beforeScore, 3);
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 3, count: 2 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Same-month date move with unchanged points must NOT write monthly summary.
    const beforeSameMonthMove = readTotalChanges(sqlite);
    const movedSameMonth = await calendar.updateActivity({
      id: rescored.id,
      version: rescored.version,
      changes: { date: '2026-12-06' },
    });
    // events(1) + account revision(1) + daily decrement(1) + daily insert(1) = 4 changes (0 monthly).
    assert.equal(readTotalChanges(sqlite) - beforeSameMonthMove, 4);
    assert.deepEqual(daily('u1'), [
      { date: '2026-12-05', points: -5, count: 1 },
      { date: '2026-12-06', points: 8, count: 1 },
    ]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Same-month date + points simultaneous move: updates daily totals,
    // retaining a zero-score day when destination points = 0.
    const movedSameMonthWithPoints = await calendar.updateActivity({
      id: movedSameMonth.id,
      version: movedSameMonth.version,
      changes: { date: '2026-12-07', points: 0 },
    });
    assert.deepEqual(daily('u1'), [
      { date: '2026-12-05', points: -5, count: 1 },
      { date: '2026-12-07', points: 0, count: 1 },
    ]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Cross-month date move + point edit removes empty source day and updates both months.
    const movedCrossMonth = await calendar.updateActivity({
      id: movedSameMonthWithPoints.id,
      version: movedSameMonthWithPoints.version,
      changes: { date: '2026-11-30', points: 10 },
    });
    assert.deepEqual(daily('u1'), [
      { date: '2026-11-30', points: 10, count: 1 },
      { date: '2026-12-05', points: -5, count: 1 },
    ]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-11' }, { month: '2026-12' }]);

    // Simultaneous user + points move (same date) transfers summaries with OLD vs NEW points
    // and bumps both users' revisions.
    const rev1Before = await calendar.readRevision();
    const rev2Before = await new Calendar(env, 'u2').readRevision();
    sqlite
      .prepare('UPDATE events SET user_id = ?, points = ? WHERE id = ?')
      .run('u2', 0, movedCrossMonth.id);
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: -5, count: 1 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);
    assert.deepEqual(daily('u2'), [{ date: '2026-11-30', points: 0, count: 1 }]);
    assert.deepEqual(monthly('u2'), [{ month: '2026-11' }]);
    assert.equal(await calendar.readRevision(), (rev1Before ?? 0) + 1);
    assert.equal(await new Calendar(env, 'u2').readRevision(), (rev2Before ?? 0) + 1);

    // Simultaneous user + date + points move across months back to u1 removes empty u2 rollups
    // (count -> 0) and creates u1 zero-score day cleanly.
    sqlite
      .prepare('UPDATE events SET user_id = ?, date = ?, points = ? WHERE id = ?')
      .run('u1', '2026-12-05', 5, movedCrossMonth.id);
    assert.deepEqual(daily('u2'), []);
    assert.deepEqual(monthly('u2'), []);
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 0, count: 2 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Failed D1 batch must roll back summary writes atomically.
    await assert.rejects(
      env.DB.batch([
        env.DB.prepare(
          'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
        ).bind('rollback-ok', '2026-12-07', '10:00', 'Rolled back', 9, 'u1'),
        env.DB.prepare(
          'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
        ).bind(second.id, '2026-12-07', '10:00', 'Duplicate PK forces rollback', 9, 'u1'),
      ]),
    );
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 0, count: 2 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);

    // Deleting one event from a multi-event day retains a remaining zero-score day, then
    // deleting the final zero-score event drops the rollup row cleanly (count -> 0).
    await calendar.updateActivity({
      id: second.id,
      version: second.version,
      changes: { points: 0 },
    });
    await calendar.deleteActivity({ id: movedCrossMonth.id, version: movedCrossMonth.version });
    assert.deepEqual(daily('u1'), [{ date: '2026-12-05', points: 0, count: 1 }]);
    assert.deepEqual(monthly('u1'), [{ month: '2026-12' }]);
    await calendar.deleteActivity({ id: second.id, version: second.version + 1 });
    assert.deepEqual(daily('u1'), []);
    assert.deepEqual(monthly('u1'), []);
  } finally {
    sqlite.close();
  }
}

async function testOverviewAndConditional304(): Promise<void> {
  let queryCount = 0;
  const { DB, sqlite } = createTestDatabase(() => {
    queryCount += 1;
  });
  const rateLimits = createMemoryRateLimits();
  const env = {
    DB,
    ...rateLimits.bindings,
    PUBLIC_URL: 'https://daymerit.test',
    ASSETS: { fetch: () => new Response('assets') },
  };
  try {
    const cookie = await issueBrowserSession(env, 'ov-1');
    await ensureUser(env, 'ov-other');
    const insert = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
    );
    insert.run('before-grid', '2026-11-29', '10:00', 'Outside Dec grid', 9, 'ov-1');
    insert.run('in-grid-start', '2026-11-30', '10:00', 'Monday of Dec week 1', 4, 'ov-1');
    insert.run('zero-a', '2026-12-10', '09:00', 'Plus', 3, 'ov-1');
    insert.run('zero-b', '2026-12-10', '10:00', 'Minus', -3, 'ov-1');
    insert.run('in-grid-end', '2027-01-03', '10:00', 'Sunday of Dec last week', 7, 'ov-1');
    insert.run('after-grid', '2027-01-04', '10:00', 'Outside Dec grid', 8, 'ov-1');
    insert.run('other-user', '2026-12-10', '11:00', 'Foreign event', 50, 'ov-other');

    const getOverview = (query: string, etag?: string) =>
      worker.fetch(
        new Request(`https://daymerit.test/api/calendar${query}`, {
          headers: {
            Cookie: cookie,
            ...(etag ? { 'If-None-Match': etag } : {}),
          },
        }),
        env,
      );

    for (const bad of ['', '?month=', '?month=2026-13', '?month=0000-01', '?month=2026-1']) {
      assert.equal((await getOverview(bad)).status, 400, `Expected 400 for ${bad}`);
    }

    const decResponse = await getOverview('?month=2026-12');
    assert.equal(decResponse.status, 200);
    const decEtag = decResponse.headers.get('ETag');
    assert.ok(decEtag);
    const dec = calendarOverviewSchema.parse(await decResponse.json());
    assert.equal(dec.month, '2026-12');
    assert.deepEqual(dec.days, [
      { date: '2026-11-30', points: 4, count: 1 },
      { date: '2026-12-10', points: 0, count: 2 },
      { date: '2027-01-03', points: 7, count: 1 },
    ]);
    assert.deepEqual(dec.months, ['2026-11', '2026-12', '2027-01']);

    // Conditional 304 must read ONLY session + user + revision (no summary queries).
    queryCount = 0;
    const notModified = await getOverview('?month=2026-12', decEtag);
    assert.equal(notModified.status, 304);
    const queriesOn304 = queryCount;

    // Requesting a different month with the old ETag must not hit 304 and must return empty period cleanly.
    queryCount = 0;
    const emptyMonthResponse = await getOverview('?month=2025-06', decEtag);
    assert.equal(emptyMonthResponse.status, 200);
    assert.ok(queryCount > queriesOn304, '304 must skip summary reads');
    const emptyMonth = calendarOverviewSchema.parse(await emptyMonthResponse.json());
    assert.equal(emptyMonth.month, '2025-06');
    assert.deepEqual(emptyMonth.days, []);
    assert.deepEqual(emptyMonth.months, ['2026-11', '2026-12', '2027-01']);
    sqlite
      .prepare('UPDATE users SET date_format=?,time_format=?,week_start=? WHERE id=?')
      .run('mdy', '12h', 'sunday', 'ov-1');
    const oldTab = await getOverview('?month=2026-12', decEtag);
    assert.equal(oldTab.status, 304);
    const invalid = await getOverview('?month=2026-12&weekStart=other');
    assert.equal(invalid.status, 400);
    const changed = await getOverview('?month=2026-12&weekStart=sunday', decEtag);
    assert.equal(changed.status, 200);
    const sunday = calendarOverviewSchema.parse(await changed.json());
    assert.deepEqual(
      sunday.days.map((day) => day.date),
      ['2026-11-29', '2026-11-30', '2026-12-10'],
    );
  } finally {
    sqlite.close();
  }
}

async function testKeysetEventsAndMcp(): Promise<void> {
  const { env, fetch, sqlite } = fixture();
  try {
    const cookie = await issueBrowserSession(env, 'ks-1');
    const { token } = await issueTestMcpAccess(env, 'ks-1');
    const insert = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
    );
    // Insert tie-breaking events with identical date/time to verify id DESC ordering.
    for (let i = 0; i < 12; i++) {
      insert.run(
        `evt-${String(i).padStart(2, '0')}`,
        '2026-12-05',
        '10:00',
        `Item ${i}`,
        i === 9 ? 0 : 1,
        'ks-1',
      );
    }
    insert.run('older', '2026-12-01', '08:00', 'Older', 2, 'ks-1');
    insert.run('newer', '2026-12-08', '18:00', 'Newer', 3, 'ks-1');

    const getEvents = (query: string, etag?: string) =>
      fetch(`https://ritm.test/api/events${query}`, {
        headers: {
          Cookie: cookie,
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
      });

    for (const bad of [
      '?offset=0',
      '?limit=1&limit=2',
      '?snapshot=1&snapshot=1',
      '?typo=1',
      '?limit=1e1',
      '?limit=9007199254740992',
      '?snapshot=1.5',
      '?__proto__=x',
    ]) {
      assert.equal((await getEvents(bad)).status, 400, bad);
    }
    assert.equal((await getEvents('?limit=0')).status, 400);
    assert.equal((await getEvents('?limit=101')).status, 400);
    assert.equal((await getEvents('?from=2026-12-10&to=2026-12-01')).status, 400);

    const collected: string[] = [];
    let cursor: string | null = null;
    let snapshot: number | null = null;
    let firstEtag: string | null = null;
    do {
      const params = new URLSearchParams({
        from: '2026-12-05',
        to: '2026-12-05',
        limit: '5',
      });
      if (cursor && snapshot !== null) {
        params.set('cursor', cursor);
        params.set('snapshot', String(snapshot));
      }
      const response = await getEvents(`?${params.toString()}`);
      assert.equal(response.status, 200);
      if (!cursor) {
        firstEtag = response.headers.get('ETag');
        assert.ok(firstEtag);
      } else {
        assert.equal(response.headers.get('ETag'), null);
      }
      const page = eventsPageSchema.parse(await response.json());
      snapshot = page.snapshot;
      cursor = page.nextCursor;
      collected.push(...page.events.map((event) => event.id));
    } while (cursor);

    assert.deepEqual(
      collected,
      Array.from({ length: 12 }, (_, idx) => `evt-${String(11 - idx).padStart(2, '0')}`),
    );
    assert.equal(
      (await getEvents('?from=2026-12-05&to=2026-12-05&limit=5', firstEtag!)).status,
      304,
    );
    assert.equal(
      (await getEvents('?from=2026-12-05&to=2026-12-05&limit=6', firstEtag!)).status,
      200,
      'Limit is part of ETag',
    );
    assert.equal(
      (await getEvents('?from=2026-12-01&to=2026-12-08&limit=5', firstEtag!)).status,
      200,
      'Date range is part of ETag',
    );

    // MCP list_events keyset continuation.
    const callMcp = async (args: Record<string, unknown>) =>
      expectReply(
        await fetch('https://ritm.test/mcp', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'list_events', arguments: args },
          }),
        }),
        replies.mcpPage,
      );
    const mcpPage1 = await callMcp({ from: '2026-12-01', to: '2026-12-08', limit: 4 });
    const structured1 = eventsPageSchema.parse(mcpPage1.result.structuredContent);
    assert.equal(structured1.events.length, 4);
    assert.ok(structured1.nextCursor);
    const mcpPage2 = await callMcp({
      from: '2026-12-01',
      to: '2026-12-08',
      limit: 4,
      cursor: structured1.nextCursor,
      snapshot: structured1.snapshot,
    });
    const structured2 = eventsPageSchema.parse(mcpPage2.result.structuredContent);
    assert.equal(structured2.events.length, 4);
    assert.notEqual(structured2.events[0]?.id, structured1.events[3]?.id);

    await ensureUser(env, 'ks-2');
    insert.run('evt-11', '2026-12-05', '10:00', 'Other account', 99, 'ks-2');
    const bot = new BotStore(env, 'ks-1');
    const range = { from: '2026-12-01', to: '2026-12-08', limit: 4 };
    const first = await bot.calendar.findActivities(range);
    const second = await bot.calendar.findActivities({
      ...range,
      cursor: structured1.nextCursor,
      snapshot: structured1.snapshot,
    });
    const web = eventsPageSchema.parse(
      await (await getEvents('?from=2026-12-01&to=2026-12-08&limit=4')).json(),
    );
    assert.deepEqual(web, structured1);
    assert.deepEqual(
      first.events.map((item) => item.id),
      web.events.map((item) => item.id),
    );
    assert.deepEqual(
      second.events.map((item) => item.id),
      structured2.events.map((item) => item.id),
    );
    assert.equal(first.nextCursor, web.nextCursor);
    assert.equal(first.events[1]?.title, 'Item 11');
    assert.equal(first.events[3]?.points, 0);
    insert.run('later', '2026-12-08', '20:00', 'Later', 1, 'ks-1');
    await assert.rejects(
      bot.calendar.findActivities({
        ...range,
        cursor: structured1.nextCursor,
        snapshot: structured1.snapshot,
      }),
      { status: 409 },
    );
  } finally {
    sqlite.close();
  }
}

async function testBoundedBotTextSearch(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'bot-1');
    const store = new BotStore(env, 'bot-1');
    const insert = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, context, description, user_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    );
    // 500 events inside a single month: needle sits at candidate #250 (deep inside description > 1000 chars).
    for (let i = 0; i < 500; i++) {
      const id = `b-${String(i).padStart(4, '0')}`;
      const isNeedle = i === 250;
      const context = isNeedle ? 'C'.repeat(700) : '';
      const description = isNeedle ? `${'D'.repeat(1200)} deep-needle-token` : 'ordinary';
      insert.run(id, '2026-12-05', '10:00', `Entry ${i}`, 1, context, description, 'bot-1');
    }
    // Also insert an old event 2 years back to verify default bounded date window.
    insert.run('old-needle', '2024-01-10', '10:00', 'Old deep-needle-token', 1, '', '', 'bot-1');

    // Page 1: scans 200 newest candidates (b-0499..b-0300), 0 matches, truthful continuation cursor.
    const page1 = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-31',
      query: 'deep-needle-token',
    });
    assert.equal(page1.events.length, 0);
    assert.equal(page1.scanned, BOT_TEXT_SEARCH_CANDIDATE_LIMIT);
    assert.equal(page1.partial, true);
    assert.ok(page1.nextCursor);
    await assert.rejects(
      store.calendar.findActivities({
        query: 'deep-needle-token',
        cursor: page1.nextCursor,
        snapshot: page1.snapshot,
      }),
      /searchedRange\.from/,
      'A continuation must pin its range instead of recalculating it across UTC midnight',
    );

    // Page 2: scans next 200 (b-0299..b-0100), finds b-0250 with projected context/description bounds.
    const page2 = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-31',
      query: 'deep-needle-token',
      cursor: page1.nextCursor,
      snapshot: page1.snapshot,
    });
    assert.equal(page2.events.length, 1);
    assert.equal(page2.events[0]?.id, 'b-0250');
    assert.equal(page2.events[0]?.context.length, 500);
    assert.equal(page2.events[0]?.description.length, 1000);
    assert.equal(page2.scanned, BOT_TEXT_SEARCH_CANDIDATE_LIMIT);
    assert.equal(page2.partial, true);
    assert.ok(page2.nextCursor);

    // Page 3: scans remaining 100 (b-0099..b-0000), finishes cleanly.
    const page3 = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-31',
      query: 'deep-needle-token',
      cursor: page2.nextCursor,
      snapshot: page2.snapshot,
    });
    assert.equal(page3.events.length, 0);
    assert.equal(page3.scanned, 100);
    assert.equal(page3.partial, false);
    assert.equal(page3.nextCursor, null);

    // Default date window excludes 2024-01-10 unless explicit from is passed.
    const boundedDefault = await store.calendar.findActivities({ query: 'Old deep-needle-token' });
    assert.ok(boundedDefault.searchedRange.from !== null);
    assert.equal(boundedDefault.events.length, 0);
    const explicitOld = await store.calendar.findActivities({
      from: '2024-01-01',
      to: '2024-12-31',
      query: 'Old deep-needle-token',
    });
    assert.equal(explicitOld.events.map((event) => event.id).join(','), 'old-needle');

    // Dense matches (>20 inside 200 candidates) resume immediately after match #20 without skipping.
    for (let i = 0; i < 30; i++) {
      insert.run(
        `dense-${String(i).padStart(2, '0')}`,
        '2026-12-08',
        '10:00',
        `Dense match ${i}`,
        1,
        '',
        '',
        'bot-1',
      );
    }
    const dense1 = await store.calendar.findActivities({
      from: '2026-12-08',
      to: '2026-12-08',
      query: 'Dense match',
    });
    assert.equal(dense1.events.length, 20);
    assert.equal(dense1.partial, true);
    assert.ok(dense1.nextCursor);
    const dense2 = await store.calendar.findActivities({
      from: '2026-12-08',
      to: '2026-12-08',
      query: 'Dense match',
      cursor: dense1.nextCursor,
      snapshot: dense1.snapshot,
    });
    assert.equal(dense2.events.length, 10);
    assert.equal(dense2.partial, false);
    assert.equal(dense2.nextCursor, null);
    assert.equal(new Set([...dense1.events, ...dense2.events].map((event) => event.id)).size, 30);
  } finally {
    sqlite.close();
  }
}

async function captureCompiledSql(
  env: ReturnType<typeof fixture>['env'],
  run: () => unknown,
): Promise<string[]> {
  const captured: string[] = [];
  const originalPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sqlText: string) => {
    captured.push(sqlText);
    return originalPrepare(sqlText);
  };
  try {
    await run();
  } finally {
    env.DB.prepare = originalPrepare;
  }
  return captured;
}

function assertNoFullTableScan(
  sqlite: DatabaseSync,
  label: string,
  sqlText: string,
  allowedScans: readonly string[] = [],
): string[] {
  const plan = explain(sqlite, sqlText);
  const forbidden = plan.filter(
    (line) =>
      /^SCAN\s+/.test(line) &&
      line !== 'SCAN CONSTANT ROW' &&
      !allowedScans.some((allowed) => line.startsWith(allowed)),
  );
  assert.equal(
    forbidden.length,
    0,
    `${label} must not full-table scan: ${plan.join(' | ')}\nSQL: ${sqlText}`,
  );
  return plan;
}

function assertCoveringRowidPrune(
  sqlite: DatabaseSync,
  label: string,
  sqlText: string,
  expectedIndex: string,
): void {
  const plan = assertNoFullTableScan(sqlite, label, sqlText);
  assert.ok(
    plan.some((line) => line.includes(`USING COVERING INDEX ${expectedIndex}`)),
    `${label} must use COVERING INDEX ${expectedIndex}: ${plan.join(' | ')}`,
  );
  assert.ok(
    plan.some((line) => line.includes('USING INTEGER PRIMARY KEY (rowid=?)')),
    `${label} must delete by rowid: ${plan.join(' | ')}`,
  );
  assert.ok(
    !plan.some((line) => line.includes('TEMP B-TREE')),
    `${label} must not require TEMP B-TREE: ${plan.join(' | ')}`,
  );
}

test('changing the upper date across a cursor uses only the tighter indexed bound', async () => {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'seek');
    const calendar = new Calendar(env, 'seek');
    sqlite.exec(`INSERT INTO events(user_id,id,date,time,title,points) VALUES
      ('seek','z','2026-03-03','09:00','new',1),
      ('seek','b','2026-03-02','08:00','tie',1),
      ('seek','a','2026-03-02','08:00','tie',1),
      ('seek','x','2026-03-01','08:00','old',1)`);
    const first = await calendar.listActivities({ limit: 2 });
    assert.ok(first.nextCursor);
    const page = { cursor: first.nextCursor, snapshot: first.snapshot, limit: 10 };
    for (const to of ['2026-03-01', '2026-03-02', '2026-03-03', undefined]) {
      const statements = await captureCompiledSql(env, async () => {
        const result = await calendar.listActivities(to ? { ...page, to } : page);
        const ids = result.events.map((event) => event.id);
        assert.deepEqual(ids, to === '2026-03-01' ? ['x'] : ['a', 'x']);
      });
      const plan = assertNoFullTableScan(sqlite, 'upper bound', statements[1]!);
      const bound = to === '2026-03-01' ? 'date<?' : '(date,time,id)<(?,?,?)';
      assert.ok(
        plan.some((line) => line.includes(`events_user_date_time_id (user_id=? AND ${bound})`)),
        plan.join(' | '),
      );
      assert.ok(!plan.some((line) => line.includes('TEMP B-TREE')));
    }
  } finally {
    sqlite.close();
  }
});

async function testQueryPlansAndSchemaHygiene(): Promise<void> {
  const { env, sqlite } = fixture();
  try {
    await ensureUser(env, 'plan-u1');
    await ensureUser(env, 'plan-u2');
    await ensureUser(env, 'plan-empty');
    // Seed a representative synthetic dataset across users.
    const insertEvent = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, user_id) VALUES(?, ?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < 600; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      const month = String((Math.floor(i / 28) % 12) + 1).padStart(2, '0');
      const year = 2024 + Math.floor(i / 336);
      insertEvent.run(
        `plan-${String(i).padStart(4, '0')}`,
        `${year}-${month}-${day}`,
        '10:00',
        `Activity ${i}`,
        1,
        i % 3 === 0 ? 'plan-u1' : 'plan-u2',
      );
    }

    const calendar = new Calendar(env, 'plan-u1');
    const overviewSql = await captureCompiledSql(env, () => calendar.readOverview('2026-12'));
    assert.equal(overviewSql.length, 3);
    const overviewDailyPlan = assertNoFullTableScan(
      sqlite,
      'Calendar.readOverview daily',
      overviewSql[1]!,
    );
    assert.ok(
      overviewDailyPlan.some((line) =>
        line.includes('PRIMARY KEY (user_id=? AND date>? AND date<?)'),
      ),
      `Unexpected overview daily plan: ${overviewDailyPlan.join(' | ')}`,
    );
    assert.ok(!overviewDailyPlan.some((line) => line.includes('TEMP B-TREE')));
    const overviewMonthsPlan = assertNoFullTableScan(
      sqlite,
      'Calendar.readOverview months',
      overviewSql[2]!,
    );
    assert.ok(overviewMonthsPlan.some((line) => line.includes('PRIMARY KEY (user_id=?)')));
    assert.ok(!overviewMonthsPlan.some((line) => line.includes('TEMP B-TREE')));

    const firstPage = await calendar.listActivities({
      from: '2024-01-01',
      to: '2026-12-31',
      limit: 50,
    });
    assert.ok(firstPage.nextCursor);
    const keysetSql = await captureCompiledSql(env, () =>
      calendar.listActivities({
        from: '2024-01-01',
        to: '2026-12-31',
        limit: 50,
        cursor: firstPage.nextCursor!,
        snapshot: firstPage.snapshot,
      }),
    );
    assert.equal(keysetSql.length, 2);
    const keysetPlan = assertNoFullTableScan(
      sqlite,
      'Calendar.listActivities keyset',
      keysetSql[1]!,
    );
    assert.ok(
      keysetPlan.some((line) =>
        line.includes(
          'INDEX events_user_date_time_id (user_id=? AND date>? AND (date,time,id)<(?,?,?))',
        ),
      ),
      `Unexpected keyset plan: ${keysetPlan.join(' | ')}`,
    );
    assert.ok(!keysetPlan.some((line) => line.includes('TEMP B-TREE')));

    const botStore = new BotStore(env, 'plan-u1');
    const boundedRange200Sql = await captureCompiledSql(env, () =>
      botStore.calendar.findActivities({
        from: '2026-11-01',
        to: '2026-12-06',
        limit: 200,
      }),
    );
    assert.equal(boundedRange200Sql.length, 2);
    const boundedRange200Plan = assertNoFullTableScan(
      sqlite,
      'BotStore.findActivities 36-day 200-event range',
      boundedRange200Sql[1]!,
    );
    assert.ok(
      boundedRange200Plan.some((line) =>
        line.includes('INDEX events_user_date_time_id (user_id=? AND date>? AND date<?)'),
      ),
      `Unexpected 200-event range plan: ${boundedRange200Plan.join(' | ')}`,
    );
    assert.ok(
      !boundedRange200Plan.some((line) => line.includes('TEMP B-TREE')),
      `BotStore.findActivities 200-event range must not require TEMP B-TREE: ${boundedRange200Plan.join(' | ')}`,
    );

    const textSearchSql = await captureCompiledSql(env, () =>
      botStore.calendar.findActivities({
        from: '2024-01-01',
        to: '2026-12-31',
        query: 'Activity',
        cursor: firstPage.nextCursor!,
        snapshot: firstPage.snapshot,
      }),
    );
    assert.equal(textSearchSql.length, 2);
    const textSearchPlan = assertNoFullTableScan(
      sqlite,
      'BotStore.findActivities text coroutine',
      textSearchSql[1]!,
      ['SCAN candidates'],
    );
    assert.ok(
      textSearchPlan.some((line) => line.includes('CO-ROUTINE candidates')),
      `BotStore.findActivities must stream candidates as a coroutine: ${textSearchPlan.join(' | ')}`,
    );
    assert.ok(
      textSearchPlan.some((line) => line.includes('INDEX events_user_date_time_id')),
      `Unexpected text search plan: ${textSearchPlan.join(' | ')}`,
    );
    assert.ok(!textSearchPlan.some((line) => line.includes('TEMP B-TREE')));

    const createTurnSql = await captureCompiledSql(env, () =>
      botStore.createOrReadTurn('plan-turn-1', 'chat-1', 'Plan turn check'),
    );
    assert.equal(createTurnSql.length, 2);
    const createTurnPlan = assertNoFullTableScan(
      sqlite,
      'BotStore.createOrReadTurn insert',
      createTurnSql[0]!,
    );
    assert.ok(
      createTurnPlan.some((line) => line.includes('sqlite_autoindex_users_1 (id=?)')),
      `BotStore.createOrReadTurn must probe users PK: ${createTurnPlan.join(' | ')}`,
    );
    assertNoFullTableScan(sqlite, 'BotStore.createOrReadTurn read', createTurnSql[1]!);

    const readLatestThreadSql = await captureCompiledSql(env, () =>
      botStore.readLatestRecentThread('chat-1'),
    );
    const latestThreadPlan = assertNoFullTableScan(
      sqlite,
      'BotStore.readLatestRecentThread',
      readLatestThreadSql[0]!,
    );
    assert.ok(
      latestThreadPlan.some((line) => line.includes('bot_threads_user_chat_order')),
      `BotStore.readLatestRecentThread must use bot_threads_user_chat_order: ${latestThreadPlan.join(' | ')}`,
    );
    assert.ok(!latestThreadPlan.some((line) => line.includes('TEMP B-TREE')));
    const readRepliesSql = await captureCompiledSql(env, () =>
      botStore.readRecentReplies('thread-1', 'turn-0', 8),
    );
    const repliesPlan = assertNoFullTableScan(
      sqlite,
      'BotStore.readRecentReplies',
      readRepliesSql[0]!,
    );
    assert.ok(!repliesPlan.some((line) => line.includes('TEMP B-TREE')));

    const routedThreadSql = await captureCompiledSql(env, () =>
      botStore.readRoutedThread('turn-0'),
    );
    assert.equal(routedThreadSql.length, 1);
    assertNoFullTableScan(sqlite, 'BotStore.readRoutedThread', routedThreadSql[0]!);

    const now = 1_800_000_000;
    const db = ormDatabase(env);

    const sweepSql = await captureCompiledSql(env, () => sweepExpired(env, now, 1));
    const indexes = [
      'request_limits_expiry',
      'oauth_tokens_expiry',
      'oauth_codes_expiry',
      'browser_sessions_expiry',
      'auth_requests_expiry',
      'email_challenges_expiry',
      'identity_approval_expiry',
      'mail_jobs_expiry',
      'shortcut_lease_expiry',
      'local_preview_expiry',
    ];
    assert.equal(sweepSql.length, indexes.length + 2);
    const receiptIndex = 'messenger_deliveries_settled_expiry';
    const page = assertNoFullTableScan(sqlite, 'delivery page', sweepSql.at(-2)!);
    assert.ok(page.some((line) => line.includes(`USING COVERING INDEX ${receiptIndex}`)));
    assert.ok(page.every((line) => !line.includes('TEMP B-TREE')));
    assertCoveringRowidPrune(sqlite, 'delivery delete', sweepSql.at(-1)!, receiptIndex);
    for (const [idx, name] of indexes.entries()) {
      assertCoveringRowidPrune(sqlite, name, sweepSql[idx]!, name);
    }

    // OAuth access lookup and active connections list (page 1 + keyset page 2).
    const accessSql = await captureCompiledSql(env, () =>
      findAccessTokenGrant(env, 'tok-hash', now, 'https://ritm.test/mcp'),
    );
    assert.equal(accessSql.length, 1);
    assertNoFullTableScan(sqlite, 'findAccessTokenGrant', accessSql[0]!);

    const connectionsSql = await captureCompiledSql(env, () =>
      listAccountConnections(env, 'plan-u1'),
    );
    assert.equal(connectionsSql.length, 1);
    const connectionsPlan = assertNoFullTableScan(
      sqlite,
      'listAccountConnections page 1',
      connectionsSql[0]!,
    );
    assert.ok(
      connectionsPlan.some((line) =>
        line.includes('INDEX oauth_grants_user_revoked_created_id (user_id=? AND revoked=?)'),
      ),
      `Unexpected connections page 1 plan: ${connectionsPlan.join(' | ')}`,
    );
    assert.ok(
      !connectionsPlan.some((line) => line.includes('TEMP B-TREE')),
      `listAccountConnections page 1 must not require TEMP B-TREE: ${connectionsPlan.join(' | ')}`,
    );

    const connectionsPage2Sql = await captureCompiledSql(env, () =>
      listAccountConnections(env, 'plan-u1', {
        limit: 50,
        cursor: { created_at: now, id: 'grant-cursor-id' },
      }),
    );
    assert.equal(connectionsPage2Sql.length, 1);
    const connectionsPage2Plan = assertNoFullTableScan(
      sqlite,
      'listAccountConnections page 2',
      connectionsPage2Sql[0]!,
    );
    assert.ok(
      connectionsPage2Plan.some((line) =>
        line.includes(
          'INDEX oauth_grants_user_revoked_created_id (user_id=? AND revoked=? AND (created_at,id)<(?,?))',
        ),
      ),
      `Unexpected connections page 2 plan: ${connectionsPage2Plan.join(' | ')}`,
    );
    assert.ok(
      !connectionsPage2Plan.some((line) => line.includes('TEMP B-TREE')),
      `listAccountConnections page 2 must not require TEMP B-TREE: ${connectionsPage2Plan.join(' | ')}`,
    );

    // Calendar.createActivity atomic user-existence insert + composite PK point lookup.
    const createActivitySql = await captureCompiledSql(env, () =>
      calendar.createActivity({
        id: 'plan-create-atomic',
        date: '2026-12-09',
        time: '09:00',
        title: 'Plan check create',
        points: 2,
        context: '',
        description: '',
      }),
    );
    assert.equal(createActivitySql.length, 1);
    const createPlan = assertNoFullTableScan(
      sqlite,
      'Calendar.createActivity',
      createActivitySql[0]!,
    );
    assert.ok(
      createPlan.some((line) => line.includes('sqlite_autoindex_users_1 (id=?)')),
      `Calendar.createActivity must probe users PK: ${createPlan.join(' | ')}`,
    );
    const getActivitySql = await captureCompiledSql(env, () =>
      calendar.getActivity('plan-create-atomic'),
    );
    assert.equal(getActivitySql.length, 1);
    const getActivityPlan = assertNoFullTableScan(
      sqlite,
      'Calendar.getActivity composite PK',
      getActivitySql[0]!,
    );
    assert.ok(
      getActivityPlan.some((line) =>
        line.includes('sqlite_autoindex_events_1 (user_id=? AND id=?)'),
      ),
      `Calendar.getActivity must use composite PK (user_id, id): ${getActivityPlan.join(' | ')}`,
    );

    // B14 #3: bot_threads ordered by (updated_at DESC, id DESC) eliminates TEMP B-TREE.
    const orderedThreadsSql = await captureCompiledSql(env, () =>
      db
        .select()
        .from(botThreads)
        .where(and(eq(botThreads.user_id, 'plan-u1'), eq(botThreads.chat_id, 'chat-1')))
        .orderBy(desc(botThreads.updated_at), desc(botThreads.id))
        .limit(8)
        .all(),
    );
    assert.equal(orderedThreadsSql.length, 1);
    const orderedThreadsPlan = assertNoFullTableScan(
      sqlite,
      'bot_threads ordered by (updated_at DESC, id DESC)',
      orderedThreadsSql[0]!,
    );
    assert.ok(
      orderedThreadsPlan.some((line) =>
        line.includes('INDEX bot_threads_user_chat_order (user_id=? AND chat_id=?)'),
      ),
      `Unexpected bot_threads order plan: ${orderedThreadsPlan.join(' | ')}`,
    );
    assert.ok(
      !orderedThreadsPlan.some((line) => line.includes('TEMP B-TREE')),
      `bot_threads ordered by id DESC must not require TEMP B-TREE: ${orderedThreadsPlan.join(' | ')}`,
    );

    // Real recoveryStatements (including owned + active EXISTS guards).
    const recoverySql = await captureCompiledSql(env, () =>
      recoveryStatements(
        env,
        {
          hash: 'reset-hash',
          purpose: 'reset',
          email: 'plan@example.test',
          user_id: 'plan-u1',
          language: 'en',
          expires_at: now + 1800,
          used_at: null,
          password_salt: 'salt',
        },
        'plan-u1',
        'digest',
        'salt',
        now,
      ),
    );
    assert.equal(recoverySql.length, 7);
    for (const [idx, sqlText] of recoverySql.entries()) {
      assertNoFullTableScan(sqlite, `recoveryStatements[${idx}]`, sqlText);
    }
    const recoveryGrantsPlan = explain(
      sqlite,
      recoverySql.find((stmt) => stmt.includes('oauth_grants'))!,
    );
    assert.ok(
      recoveryGrantsPlan.some((line) =>
        line.includes('INDEX oauth_grants_user_revoked_created_id (user_id=? AND revoked=?)'),
      ),
      `recoveryStatements oauth_grants must filter active grants via index: ${recoveryGrantsPlan.join(' | ')}`,
    );

    // Account adoption eligibility, atomic adoption + orphan cleanup, and Telegram unlink.
    const canAdoptSql = await captureCompiledSql(env, () =>
      canAdoptEmptyAccount(env, 'plan-empty', 'plan-u1'),
    );
    assert.equal(canAdoptSql.length, 1);
    for (const [idx, sqlText] of canAdoptSql.entries()) {
      assertNoFullTableScan(sqlite, `canAdoptEmptyAccount[${idx}]`, sqlText);
    }

    const adoptionSql = await captureCompiledSql(env, () =>
      approveEmptyAccountAdoption(
        env,
        'adopt-req',
        'plan-empty',
        'plan-u1',
        '777',
        'invalid-proof',
      ),
    );
    assert.ok(adoptionSql.some((statement) => /delete from "users"/i.test(statement)));
    for (const [idx, sqlText] of adoptionSql.entries()) {
      assertNoFullTableScan(sqlite, `approveEmptyAccountAdoption[${idx}]`, sqlText);
    }

    const linkSql = await captureCompiledSql(env, async () => {
      await botLinkState(env, 'plan-u1', '777', 'plan-empty');
      await advanceRemoval(env, 'plan-u1', '777', 'p');
      await pendingMerge(env, 'plan-u1', '777');
      await cancelAction(env, 'plan-u1', '777', 'p');
      await cancelAction(env, 'plan-u1', '777', 'p', true);
      for (const choice of [
        'erase',
        'detach',
        { web: 'plan-empty', linkHash: 'request' },
      ] as const) {
        await finishBotAction(env, 'plan-u1', '777', 'p', choice);
      }
    });
    for (const [idx, query] of linkSql.entries()) {
      const plan = assertNoFullTableScan(sqlite, `bot actions[${idx}]`, query);
      assert.doesNotMatch(plan.join(' '), /browser_sessions_pending\b/);
      if (query.includes('ORDER BY') || query.includes('order by')) {
        assert.match(plan.join(' '), /auth_requests_sender/);
      }
    }
    const logoutAllSql = await captureCompiledSql(env, () =>
      deleteAllSessionsForUser(env, 'plan-u1', 'plan-cookie-hash'),
    );
    assert.equal(logoutAllSql.length, 2);
    assertNoFullTableScan(sqlite, 'logout', logoutAllSql[1]!);
    assertNoFullTableScan(sqlite, 'deleteAllSessionsForUser', logoutAllSql[0]!);

    const rotateRevokeSql = await captureCompiledSql(env, () =>
      createApprovedSession(
        env,
        {
          cookieHash: 'plan-rotated-cookie',
          now,
          approvedAt: now - 300,
          userId: 'plan-u1',
          authMethod: 'telegram',
        },
        {
          replaceCookieHash: 'plan-cookie-hash',
          revokeOtherSessionsForUser: 'plan-u1',
        },
      ),
    );
    assert.equal(rotateRevokeSql.length, 3);
    assertNoFullTableScan(sqlite, 'revoke', rotateRevokeSql[2]!);
    assertNoFullTableScan(
      sqlite,
      'createApprovedSession revokeOtherSessionsForUser',
      rotateRevokeSql[1]!,
    );

    const unlinkSql = await captureCompiledSql(env, () =>
      deleteMessengerLink(env, 'plan-u1', 'plan-cookie-hash', 'plan-challenge'),
    );
    assert.equal(unlinkSql.length, 3);
    for (const [idx, sqlText] of unlinkSql.entries()) {
      assertNoFullTableScan(sqlite, `deleteMessengerLink[${idx}]`, sqlText);
    }

    const removeEmailSql = await captureCompiledSql(env, () =>
      deleteAccountEmail(
        env,
        'plan-u1',
        'plan-cookie-hash',
        {
          email: 'plan@example.test',
          noticeId: 'plan-notice',
          challenge: 'plan-challenge',
        },
        { channel: 'telegram', identity: '123' },
      ),
    );
    assert.equal(removeEmailSql.length, 5);
    for (const [idx, sqlText] of removeEmailSql.entries()) {
      assertNoFullTableScan(sqlite, `deleteAccountEmail[${idx}]`, sqlText);
    }

    const deleteAccountSql = await captureCompiledSql(env, () => deleteAccount(env, 'plan-u1'));
    assert.ok(deleteAccountSql.some((statement) => /delete from "users"/i.test(statement)));
    for (const [idx, sqlText] of deleteAccountSql.entries()) {
      assertNoFullTableScan(sqlite, `deleteAccount[${idx}]`, sqlText);
    }

    // Multi-key materialized-CTE rate limit reservation (only scanning tiny VALUES CTEs is expected).
    const rateLimitSql = await captureCompiledSql(env, () =>
      reserveD1Limits(
        env,
        [
          { key: 'plan-rl-1', limit: 10, seconds: 60 },
          { key: 'plan-rl-2', limit: 20, seconds: 300 },
        ],
        { now },
      ),
    );
    assert.equal(rateLimitSql.length, 1);
    const rateLimitPlan = assertNoFullTableScan(sqlite, 'reserveD1Limits', rateLimitSql[0]!, [
      'SCAN 2 CONSTANT ROWS',
      'SCAN r',
      'SCAN blocked',
    ]);
    assert.ok(
      rateLimitPlan.some((line) =>
        line.includes('SEARCH rl USING INDEX sqlite_autoindex_request_limits_1 (key=?)'),
      ),
      `reserveD1Limits must probe request_limits by PK: ${rateLimitPlan.join(' | ')}`,
    );

    const profileUser = await ensureUser(env, 'plan-profile-u1');
    const profileSql = await captureCompiledSql(env, () => profileForUser(env, profileUser));
    assert.equal(profileSql.length, 4);
    for (const [idx, sqlText] of profileSql.entries()) {
      assertNoFullTableScan(sqlite, `profileForUser[${idx}]`, sqlText);
    }
    const mcpGrantPlan = explain(
      sqlite,
      profileSql.find((query) => query.includes('oauth_grants'))!,
    );
    assert.ok(
      mcpGrantPlan.some((line) => line.includes('oauth_grants_user_revoked_created_id')),
      `profileForUser MCP check must use oauth_grants_user_revoked_created_id: ${mcpGrantPlan.join(' | ')}`,
    );

    const otherUser = await ensureUser(env, 'plan-profile-u2');
    assert.equal((await profileForUser(env, profileUser)).hasMcpConnection, false);
    await issueTestMcpAccess(env, otherUser.id);
    assert.equal((await profileForUser(env, profileUser)).hasMcpConnection, false);
    assert.equal((await profileForUser(env, otherUser)).hasMcpConnection, true);
    sqlite.prepare('UPDATE oauth_grants SET revoked = 1 WHERE user_id = ?').run(otherUser.id);
    assert.equal((await profileForUser(env, otherUser)).hasMcpConnection, false);

    const indexNames = new Set(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map((row) => String(sqlRow(row).name)),
    );
    assert.equal(indexNames.has('events_user_date_time_id'), true);
    assert.equal(indexNames.has('oauth_grants_user_revoked_created_id'), true);
    assert.equal(indexNames.has('bot_threads_user_chat_order'), true);
    assert.equal(indexNames.has('messenger_deliveries_settled_expiry'), true);
    assert.equal(indexNames.has('email_challenges_email'), true);
    assert.equal(indexNames.has('email_challenges_user'), true);
    assert.equal(indexNames.has('oauth_tokens_grant'), true);
    assert.equal(indexNames.has('bot_operations_user'), true);
    for (const dropped of [
      'events_date_time',
      'events_user_date',
      'bot_threads_chat',
      'bot_threads_chat_order',
      'bot_threads_user_chat',
      'bot_turns_chat',
      'bot_turns_chat_order',
      'bot_turns_thread',
      'email_challenges_identity',
      'messenger_deliveries_updated',
      'oauth_grants_user',
      'oauth_grants_user_revoked_created',
    ]) {
      assert.equal(indexNames.has(dropped), false, `Redundant index should be dropped: ${dropped}`);
    }

    // Keep the MCP ownership blocker until its last consumer retires.
    const tableNames = new Set(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(sqlRow(row).name)),
    );
    assert.ok(tableNames.has('mcp_tokens'));
    for (const legacy of ['event_revision', 'scoring_rubric', 'auth_attempts', 'migration_state']) {
      assert.equal(tableNames.has(legacy), false, `Bootstrap table remains: ${legacy}`);
    }
  } finally {
    sqlite.close();
  }
}

describe('calendar overview rollups, triggers, keyset paging, and SQL query plans', () => {
  test('validates shared calendar contract helpers and cursor encoding', testSharedContractHelpers);
  test(
    'maintains daily and monthly summary triggers and rolls back on failure',
    testSummaryTriggersAndRollback,
  );
  test(
    'serves calendar overview rollups and conditional 304 responses',
    testOverviewAndConditional304,
  );
  test('paginates events with keyset cursors across browser API and MCP', testKeysetEventsAndMcp);
  test(
    'bounds bot text search queries with safe pagination and escaping',
    testBoundedBotTextSearch,
  );
  test(
    'verifies compiled SQL query plans avoid full table scans and preserve legacy schema hygiene',
    testQueryPlansAndSchemaHygiene,
  );
});
