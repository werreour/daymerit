import { toolGuide, toolEvent, toolDeletion } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import {
  BOT_FIND_EVENTS_LIMIT,
  BOT_FIND_EVENTS_RANGE_MAX_LIMIT,
} from '../../src/server/models/activity-search.js';
import { BotStore } from '../../src/server/models/bot.js';
import type { ModelItem } from '../../src/server/use-cases/bot/ai-types.js';
import {
  compactTurnState,
  MAX_FIND_EVENTS_OUTPUT_BYTES,
  MAX_TURN_STATE_BYTES,
  serializeToolOutput,
  jsonUtf8Bytes,
  WRITE_RECEIPT_BYTES,
  utf8Bytes,
} from '../../src/server/use-cases/bot/state-budget.js';
import {
  advertisedBotTools,
  telegramTools,
  botToolCallSchema,
} from '../../src/server/use-cases/bot/tool-definitions.js';
import { parse } from '../../src/shared/schemas.js';
import { createTestBotService, fixture, sqlRow } from '../support.js';

test('large event confirmations fit the reserved state space and retain link data', () => {
  const event = { id: 'tg-1', date: '2026-03-05', points: 2, version: 1 };
  const output = serializeToolOutput('add_event', {
    event: { ...event, title: '星'.repeat(300) },
    rule: '星'.repeat(2000),
    quantity: 1,
  });
  assert.ok(jsonUtf8Bytes(output) <= WRITE_RECEIPT_BYTES);
  assert.deepEqual(JSON.parse(output), { event, quantity: 1 });
});

test('all bot channels advertise a single confirmed one-off total', () => {
  for (const tools of [advertisedBotTools, telegramTools]) {
    const add = tools.find((tool) => tool.name === 'add_event');
    assert.ok(add);
    assert.ok(add.parameters.required.includes('oneOffPoints'));
    assert.match(add.description, /owner-approved total/);
  }
  const batch = telegramTools.find((tool) => tool.name === 'batch_events');
  assert.match(JSON.stringify(batch?.parameters), /oneOffPoints/);
});

test('one-off totals including zero are idempotent and never change the guide', async () => {
  const { env, sqlite } = fixture();
  try {
    const { bot, profile } = await createTestBotService(env, '123');
    const store = new BotStore(env, profile.id);
    const turnId = 'one-off';
    const { rubric } = await bot.openTurn({ id: turnId, chatId: 'chat', text: 'Log these once' });
    const args = {
      title: 'Appointment',
      date: '2026-12-09',
      time: '15:30',
      context: '',
      description: '',
      ruleId: null,
      quantity: 1,
      rubricVersion: rubric.version,
      unitPoints: null,
      scoreReason: null,
    };
    const add = async (callId: string, fields: object) =>
      toolEvent.parse(
        await bot.runTool(
          parse(botToolCallSchema, {
            turnId,
            callId,
            name: 'add_event',
            args: { ...args, ...fields },
          }),
        ),
      );
    await assert.rejects(add('unknown', { ruleId: 'missing' }), {
      message: 'No matching rule. Ask the owner about a one-off score or a new rule.',
    });
    for (const oneOffPoints of [0, 7, -4]) {
      const result = await add(String(oneOffPoints), { oneOffPoints });
      assert.equal((await store.calendar.readActivity(result.event.id))?.points, oneOffPoints);
      // A rollback must match the receipt written by the compatibility reader.
      const replay = parse(botToolCallSchema, {
        turnId,
        callId: String(oneOffPoints),
        name: 'add_event',
        args: { oneOffPoints, ...args },
      });
      assert.equal(
        JSON.stringify(replay.args),
        JSON.stringify({
          title: args.title,
          date: args.date,
          time: args.time,
          context: '',
          description: '',
          ruleId: null,
          rubricVersion: rubric.version,
          quantity: 1,
          oneOffPoints,
        }),
      );
      assert.deepEqual(await add(String(oneOffPoints), { oneOffPoints }), result);
    }
    for (const [index, invalid] of [
      {},
      { oneOffPoints: null },
      { oneOffPoints: 0, quantity: 2 },
      { oneOffPoints: 0, ruleId: 'walk' },
      { oneOffPoints: 4, unitPoints: 2 },
      { oneOffPoints: 1000 },
      { oneOffPoints: 1.5 },
    ].entries()) {
      await assert.rejects(add(`invalid-${index}`, invalid), { status: 400 });
    }
    await assert.rejects(add('stale', { oneOffPoints: 0, rubricVersion: rubric.version + 1 }), {
      status: 409,
    });
    assert.deepEqual(await store.readGuide(), rubric);
  } finally {
    sqlite.close();
  }
});

test('checkpoint retries reuse the receipt for both rule formats and mixed batches', async () => {
  const { env, sqlite } = fixture();
  try {
    const { bot } = await createTestBotService(env, '123');
    const id = 'checkpoint';
    const { rubric } = await bot.openTurn({ id, chatId: 'chat', text: 'Walk' });
    const { runTool } = await import('../../src/server/use-cases/bot/tool-execution.js');
    const invoke = (name: string, callId: string, args: object) =>
      runTool(
        bot,
        id,
        { type: 'function_call', name, call_id: callId, arguments: JSON.stringify(args) },
        true,
      );
    const guide = toolGuide.parse(
      await invoke('update_rubric', 'guide', {
        version: rubric.version,
        document: {
          notes: '',
          rules: [{ id: 'walk', title: 'Walk', unit: 'walk', criteria: 'A walk', points: 3 }],
        },
      }),
    );
    const old = {
      ruleId: 'walk',
      quantity: 1,
      rubricVersion: guide.version,
      unitPoints: null,
      scoreReason: null,
      context: '',
      description: '',
      date: '2026-12-15',
      time: '12:00',
      title: 'Walk',
    };
    const current = { ...old, oneOffPoints: null };
    const saved = await invoke('add_event', 'first', old);
    assert.deepEqual(await invoke('add_event', 'first', current), saved);
    const batch = {
      actions: [
        { name: 'add_event', args: current },
        {
          name: 'add_event',
          args: { ...current, ruleId: null, oneOffPoints: 0, title: 'Appointment' },
        },
      ],
    };
    const receipt = await invoke('batch_events', 'batch', batch);
    assert.deepEqual(await invoke('batch_events', 'batch', batch), receipt);
    const row = sqlRow(
      sqlite.prepare('SELECT COUNT(*) AS count, SUM(points) AS total FROM events').get(),
    );
    assert.equal(row.count, 3);
    assert.equal(row.total, 6);
  } finally {
    sqlite.close();
  }
});

describe('bot store', () => {
  const { env: config, sqlite } = fixture();

  afterAll(() => {
    sqlite.close();
  });

  test('handles backend negative scoring, idempotent tool receipts, multilingual event storage, stale rubric checks, and rubric restore', async () => {
    const { bot } = await createTestBotService(config, '123');
    const id = `store-test-${crypto.randomUUID()}`;
    const turn = await bot.openTurn({
      id,
      chatId: '-999987651',
      text: 'Store regression test',
    });
    const original = turn.rubric;
    const call = async (callId: string, name: string, args: unknown) =>
      bot.runTool(parse(botToolCallSchema, { turnId: id, callId, name, args }));
    const guide = toolGuide.parse(
      await call('rule', 'update_rubric', {
        version: original.version,
        document: {
          notes: original.notes,
          rules: [
            ...original.rules,
            {
              id: 'test-penalty',
              title: 'Test distraction',
              unit: 'occurrence',
              criteria: 'A test distraction.',
              points: -3,
            },
          ],
        },
      }),
    );
    try {
      const args = {
        title: 'Test activity',
        date: '2026-12-05',
        time: '10:00',
        context: 'English context',
        description: 'English description',
        ruleId: 'test-penalty',
        rubricVersion: guide.version,
        quantity: 2,
      };
      const added = toolEvent.parse(await call('create', 'add_event', args));
      assert.equal(added.event.points, -6);
      assert.deepEqual(await call('create', 'add_event', args), added);
      const localized = toolEvent.parse(
        await call('localized', 'add_event', {
          ...args,
          title: 'Русский заголовок',
          context: 'Контекст',
          description: 'Описание',
        }),
      );
      assert.equal(localized.event.title, 'Русский заголовок');
      assert.equal(localized.event.points, -6);
      await assert.rejects(call('empty-title', 'add_event', { ...args, title: '   ' }), {
        status: 400,
      });
      await assert.rejects(
        call('stale', 'add_event', { ...args, rubricVersion: original.version }),
        {
          status: 409,
        },
      );
      const edited = toolEvent.parse(
        await call('edit', 'edit_event', {
          id: added.event.id,
          version: 1,
          changes: { points: 4 },
        }),
      );
      assert.equal(edited.event.version, 2);
      assert.deepEqual(
        await call('edit', 'edit_event', {
          id: added.event.id,
          version: 1,
          changes: { points: 4 },
        }),
        edited,
      );
      const deleted = toolDeletion.parse(
        await call('delete', 'delete_event', { id: added.event.id, version: 2 }),
      );
      assert.equal(deleted.deleted.id, added.event.id);
      assert.deepEqual(
        await call('delete', 'delete_event', { id: added.event.id, version: 2 }),
        deleted,
      );
    } finally {
      const current = toolGuide.parse(await call('current', 'read_rubric', {}));
      await call('restore', 'update_rubric', {
        version: current.version,
        document: { notes: original.notes, rules: original.rules },
      });
    }
  });

  test('ignores stale bindTurnToThread calls without mutating unrelated threads', async () => {
    const { bot, store } = await createTestBotService(config, '123');
    await bot.openTurn({
      id: 'routing-race',
      chatId: 'routing-chat',
      text: 'Pending routing',
    });
    const pendingTurn = await store.readTurn('routing-race');
    assert.ok(pendingTurn);
    for (const threadId of ['routing-winner', 'routing-loser']) {
      sqlite
        .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
        .run(threadId, 'routing-chat', 'en', pendingTurn.user_id);
    }
    await store.bindTurnToThread(pendingTurn, 'routing-winner', 'de');
    await store.bindTurnToThread(pendingTurn, 'routing-loser', 'ja');
    assert.equal(
      sqlRow(sqlite.prepare('SELECT language FROM bot_threads WHERE id=?').get('routing-loser'))
        .language,
      'en',
      'A stale routing attempt must not alter an unrelated thread',
    );
  });

  test('enforces range-aware find_events limits (<=36 days up to 200, >36 days or unbounded capped at 20) and compacts 180 events within budget', async () => {
    const { bot, store, profile } = await createTestBotService(config, '456');
    const insertEvent = sqlite.prepare(
      'INSERT INTO events(id, date, time, title, points, context, description, user_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
    );
    // Seed 45 events across a 14-day window (2026-12-01..2026-12-14) and 165 more across 2026-12-15..2027-01-05 (210 total in 36 inclusive days).
    for (let i = 0; i < 45; i++) {
      const day = String((i % 14) + 1).padStart(2, '0');
      const minute = String(i % 60).padStart(2, '0');
      insertEvent.run(
        `tg-${String(i).padStart(64, '0')}`,
        `2026-12-${day}`,
        `09:${minute}`,
        `Focus session ${i}`,
        4,
        `Context for session ${i}: `.repeat(8),
        `Detailed reflection note ${i}: `.repeat(12),
        profile.id,
      );
    }
    for (let i = 0; i < 165; i++) {
      const offsetDays = 14 + (i % 22);
      const date = new Date(Date.UTC(2026, 11, 1 + offsetDays)).toISOString().slice(0, 10);
      const hour = String(10 + Math.floor(i / 60)).padStart(2, '0');
      const minute = String(i % 60).padStart(2, '0');
      insertEvent.run(
        `tg-${String(i + 100).padStart(64, '0')}`,
        date,
        `${hour}:${minute}`,
        `Habit entry ${i}`,
        2,
        `Context ${i}: `.repeat(8),
        `Description ${i}: `.repeat(12),
        profile.id,
      );
    }
    // Seed 1 extra event on day 37 (2027-01-06).
    insertEvent.run(
      `tg-${'9'.repeat(64)}`,
      '2027-01-06',
      '12:00',
      'Day 37 event',
      3,
      'ctx',
      'desc',
      profile.id,
    );

    const turnId = `range-limit-turn-${crypto.randomUUID()}`;
    await bot.openTurn({ id: turnId, chatId: '456', text: 'Reflect on my recent month' });

    // Omitting limit on a 14-day range still defaults to 20.
    const defaultPage = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-14',
    });
    assert.equal(defaultPage.limit, BOT_FIND_EVENTS_LIMIT);
    assert.equal(defaultPage.events.length, 20);
    assert.equal(defaultPage.partial, true);

    // 14-day range with limit 200 returns all 45 events in one tool call with server-computed totalPoints.
    const twoWeekPage = (await bot.runTool(
      parse(botToolCallSchema, {
        turnId,
        callId: 'find-14d',
        name: 'find_events',
        args: { from: '2026-12-01', to: '2026-12-14', limit: 200 },
      }),
    )) as Awaited<ReturnType<typeof store.calendar.findActivities>>;
    assert.equal(twoWeekPage.limit, BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    assert.equal(twoWeekPage.events.length, 45);
    assert.equal(twoWeekPage.totalPoints, 45 * 4);
    assert.equal(twoWeekPage.partial, false);
    assert.equal(twoWeekPage.nextCursor, null);

    // 1-day range and leap-year 36-day range (2028-02-01..2028-03-07) qualify for limit 200; leap-year 37-day range clamps to 20.
    const oneDayPage = await store.calendar.findActivities({
      from: '2026-12-05',
      to: '2026-12-05',
      limit: 200,
    });
    assert.equal(oneDayPage.limit, BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    assert.ok(oneDayPage.events.length > 0);
    assert.equal(
      oneDayPage.totalPoints,
      oneDayPage.events.reduce((sum, event) => sum + event.points, 0),
    );
    const leap36 = await store.calendar.findActivities({
      from: '2028-02-01',
      to: '2028-03-07',
      limit: 200,
    });
    assert.equal(leap36.limit, BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    const leap37 = await store.calendar.findActivities({
      from: '2028-02-01',
      to: '2028-03-08',
      limit: 200,
    });
    assert.equal(leap37.limit, BOT_FIND_EVENTS_LIMIT);

    // Text query + limit 200 inside a <=36-day range returns >20 matching rows within the 200-candidate scan bound.
    const textRangePage = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-14',
      query: 'Focus session',
      limit: 200,
    });
    assert.equal(textRangePage.limit, BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    assert.equal(textRangePage.events.length, 45);
    assert.equal(textRangePage.totalPoints, 45 * 4);
    assert.equal(textRangePage.scanned, 45);
    assert.equal(textRangePage.partial, false);

    // 36-day inclusive range (2026-12-01..2027-01-05) with limit 200 returns 200 then paginates the remaining 10 cleanly.
    const monthPage1 = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2027-01-05',
      limit: 200,
    });
    assert.equal(monthPage1.limit, 200);
    assert.equal(monthPage1.events.length, 200);
    assert.equal(monthPage1.partial, true);
    assert.ok(monthPage1.nextCursor);

    const monthPage2 = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2027-01-05',
      limit: 200,
      cursor: monthPage1.nextCursor,
      snapshot: monthPage1.snapshot,
    });
    assert.equal(monthPage2.limit, 200);
    assert.equal(monthPage2.events.length, 10);
    assert.equal(monthPage1.totalPoints + monthPage2.totalPoints, 45 * 4 + 165 * 2);
    assert.equal(monthPage2.partial, false);
    assert.equal(monthPage2.nextCursor, null);
    const uniqueIds = new Set([
      ...monthPage1.events.map((event) => event.id),
      ...monthPage2.events.map((event) => event.id),
    ]);
    assert.equal(uniqueIds.size, 210);

    // 37-day inclusive range (2026-12-01..2027-01-06) stays capped at 20 even when limit 200 is requested.
    const tooWidePage = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2027-01-06',
      limit: 200,
    });
    assert.equal(tooWidePage.limit, BOT_FIND_EVENTS_LIMIT);
    assert.equal(tooWidePage.events.length, BOT_FIND_EVENTS_LIMIT);
    assert.equal(tooWidePage.partial, true);

    // Unbounded / single-bound queries stay capped at 20 even when limit 200 is requested.
    const missingFrom = await store.calendar.findActivities({ to: '2027-01-05', limit: 200 });
    assert.equal(missingFrom.limit, BOT_FIND_EVENTS_LIMIT);
    assert.equal(missingFrom.events.length, BOT_FIND_EVENTS_LIMIT);
    const missingTo = await store.calendar.findActivities({ from: '2026-12-01', limit: 200 });
    assert.equal(missingTo.limit, BOT_FIND_EVENTS_LIMIT);
    assert.equal(missingTo.events.length, BOT_FIND_EVENTS_LIMIT);
    const unbounded = await store.calendar.findActivities({ limit: 200 });
    assert.equal(unbounded.limit, BOT_FIND_EVENTS_LIMIT);
    assert.equal(unbounded.events.length, BOT_FIND_EVENTS_LIMIT);

    // serializeToolOutput compacts 200 events within MAX_FIND_EVENTS_OUTPUT_BYTES without dropping events.
    const serialized200 = serializeToolOutput('find_events', monthPage1);
    assert.ok(
      utf8Bytes(serialized200) <= MAX_FIND_EVENTS_OUTPUT_BYTES,
      `Expected <= ${MAX_FIND_EVENTS_OUTPUT_BYTES} bytes, got ${utf8Bytes(serialized200)}`,
    );
    const decoded200 = JSON.parse(serialized200) as {
      events: unknown[];
      totalPoints: number;
      omittedEvents?: number;
      truncated?: boolean;
    };
    assert.equal(decoded200.events.length, 200);
    assert.equal(decoded200.totalPoints, monthPage1.totalPoints);
    assert.equal(decoded200.omittedEvents, undefined);
    assert.equal(decoded200.truncated, true);

    // When tight maxBytes drops tail events, boundFindEventsFallback recomputes nextCursor so pagination never skips dropped rows.
    const tightSerialized = serializeToolOutput('find_events', twoWeekPage, 2_500);
    assert.ok(utf8Bytes(tightSerialized) <= 2_500);
    const tightDecoded = JSON.parse(tightSerialized) as {
      events: { id: string; points: number }[];
      totalPoints: number;
      nextCursor: string | null;
      omittedEvents: number;
      partial: boolean;
    };
    assert.equal(tightDecoded.partial, true);
    assert.ok(tightDecoded.events.length > 0 && tightDecoded.events.length < 45);
    assert.equal(tightDecoded.omittedEvents, 45 - tightDecoded.events.length);
    assert.equal(
      tightDecoded.totalPoints,
      tightDecoded.events.reduce((sum, event) => sum + event.points, 0),
    );
    assert.ok(tightDecoded.nextCursor);
    const resumedAfterDrop = await store.calendar.findActivities({
      from: '2026-12-01',
      to: '2026-12-14',
      limit: 200,
      cursor: tightDecoded.nextCursor,
      snapshot: twoWeekPage.snapshot,
    });
    assert.equal(tightDecoded.events.length + resumedAfterDrop.events.length, 45);
    assert.equal(
      resumedAfterDrop.events[0]?.id,
      twoWeekPage.events[tightDecoded.events.length]?.id,
    );

    // 5 consecutive 200-event pages (80-char IDs + multibyte/escaped titles) compact cleanly via per-day rollups without 413.
    const multiPageState: ModelItem[] = [{ role: 'user', content: 'Reflect on my last 5 months' }];
    for (let pageIndex = 0; pageIndex < 5; pageIndex++) {
      const syntheticEvents = Array.from({ length: 200 }, (_, index) => ({
        id: `evt-p${pageIndex}-${String(index).padStart(73, '0')}`,
        date: `2026-${String(7 + pageIndex).padStart(2, '0')}-${String((index % 28) + 1).padStart(2, '0')}`,
        time: `${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}`,
        title: `Запись "${pageIndex}-${index}" \\ 日本語テスト`,
        points: 3,
        version: 1,
        context: 'c'.repeat(200),
        description: 'd'.repeat(200),
      }));
      const pageOutput = serializeToolOutput('find_events', {
        events: syntheticEvents,
        totalPoints: 600,
        limit: 200,
        nextCursor: null,
        snapshot: 1,
        partial: false,
        scanned: 200,
        searchedRange: { from: '2026-07-01', to: '2026-07-31' },
      });
      assert.ok(utf8Bytes(pageOutput) <= MAX_FIND_EVENTS_OUTPUT_BYTES);
      multiPageState.push(
        {
          type: 'function_call',
          call_id: `multi-${pageIndex}`,
          name: 'find_events',
          arguments: '{}',
        },
        {
          type: 'function_call_output',
          call_id: `multi-${pageIndex}`,
          output: pageOutput,
        },
      );
      const compacted = compactTurnState(multiPageState);
      assert.ok(
        utf8Bytes(JSON.stringify(compacted)) < MAX_TURN_STATE_BYTES,
        `Page ${pageIndex} exceeded MAX_TURN_STATE_BYTES`,
      );
      multiPageState.splice(0, multiPageState.length, ...compacted);
    }
    const oldestOutput = multiPageState.find(
      (item) => item.type === 'function_call_output' && item.call_id === 'multi-0',
    );
    assert.ok(oldestOutput?.output);
    const oldestParsed = JSON.parse(oldestOutput.output) as {
      compacted?: boolean;
      omittedEventDetails?: boolean;
      count?: number;
      totalPoints?: number;
      days?: { date: string; count: number; points: number }[];
      events?: unknown[];
    };
    assert.equal(oldestParsed.compacted, true);
    assert.equal(oldestParsed.omittedEventDetails, true);
    assert.equal(oldestParsed.count, 200);
    assert.equal(oldestParsed.totalPoints, 600);
    assert.equal(oldestParsed.events, undefined);
    assert.ok(Array.isArray(oldestParsed.days) && oldestParsed.days.length === 28);
    assert.equal(
      oldestParsed.days.reduce((sum, day) => sum + day.points, 0),
      600,
    );
  });
});
