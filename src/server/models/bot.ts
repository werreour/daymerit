import { TelegramIntroductionStore } from './telegram-introduction.js';
import { Usage } from './usage.js';
import {
  addDays,
  clippedCivilIso,
  civilIso,
  parseCivilDate,
  DAY_MS,
} from '../../shared/civil-date.js';
import { guideUpdate, eventInsert, eventUpdate, eventDelete } from './calendar-writes.js';
import { and, asc, lt, lte, desc, eq, exists, gte, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import {
  decodeEventCursor,
  encodeEventCursor,
  type EventCursorKey,
} from '../../shared/calendar-api.js';
import { fail } from '../../shared/errors.js';
import { parse, storedGuide, type EventInput, type Guide } from '../../shared/schemas.js';
import type { Activity, Env, ThreadRow, TurnRow } from '../core/types.js';
import { eventsKeysetWhere } from './events-query.js';
import { database, prepareSql } from './orm/client.js';
import { TargetStore } from './targets.js';
import {
  botOperations,
  botThreads,
  botTurns,
  events,
  userDailySummaries,
  userRevisions,
  userRubrics,
  users,
} from './orm/schema.js';

export const BOT_PERIOD_SUMMARY_LIMIT = 124;
export const BOT_FIND_EVENTS_LIMIT = 20;
export const BOT_FIND_EVENTS_RANGE_MAX_LIMIT = 200;
export const BOT_FIND_EVENTS_RANGE_MAX_DAYS = 36;
export const BOT_TEXT_SEARCH_CANDIDATE_LIMIT = 200;
export const BOT_TEXT_SEARCH_DEFAULT_DAYS = 90;

export interface BotOperationRecord {
  arguments: string;
  result: string;
}

export interface TurnMessageSummary {
  user_text: string;
  reply: string;
}

export interface WritePlan {
  addition?: boolean;
  mutation: D1PreparedStatement;
  result: unknown;
}

export interface ActivitySearchQuery {
  from?: string | undefined;
  to?: string | undefined;
  query?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  snapshot?: number | undefined;
}

export interface ActivitySearchItem {
  id: string;
  date: string;
  time: string;
  title: string;
  points: number;
  version: number;
  context: string;
  description: string;
}

export interface ActivitySearchResult {
  events: ActivitySearchItem[];
  totalPoints: number;
  limit: number;
  nextCursor: string | null;
  snapshot: number;
  partial: boolean;
  scanned: number;
  searchedRange: { from: string | null; to: string | null };
}

export interface StoredGuide extends Guide {
  version: number;
}

export interface TurnStateUpdate {
  id: string;
  state: unknown[];
  reply?: string | undefined;
  delivered?: boolean | undefined;
  memorySaved?: boolean | undefined;
}

function inclusiveDaySpan(from: string, to: string): number | null {
  const start = parseCivilDate(from);
  const end = parseCivilDate(to);
  if (!start || !end || end < start) {
    return null;
  }
  return (+end - +start) / DAY_MS + 1;
}

function resolveFindEventsLimit(
  from: string | undefined,
  to: string | undefined,
  requestedLimit: number | undefined,
): number {
  const spanDays = from && to ? inclusiveDaySpan(from, to) : null;
  const maxLimit =
    spanDays !== null && spanDays >= 1 && spanDays <= BOT_FIND_EVENTS_RANGE_MAX_DAYS
      ? BOT_FIND_EVENTS_RANGE_MAX_LIMIT
      : BOT_FIND_EVENTS_LIMIT;
  if (requestedLimit === undefined) {
    return BOT_FIND_EVENTS_LIMIT;
  }
  const normalized = Math.floor(requestedLimit);
  if (!Number.isFinite(normalized) || normalized < 1) {
    return 1;
  }
  return Math.min(normalized, maxLimit);
}

function shiftIsoDate(isoDate: string, days: number): string {
  const date = parseCivilDate(isoDate);
  if (!date) {
    fail('Invalid date.', 400);
  }
  return clippedCivilIso(addDays(date, days));
}

interface ScannedActivityRow {
  id: string;
  date: string;
  time: string;
  matched: number;
  title: string | null;
  points: number | null;
  version: number | null;
  context: string | null;
  description: string | null;
}

function summarizeScannedMatches(
  scannedRows: readonly ScannedActivityRow[],
  snapshot: number,
  range: { from: string; to: string | undefined },
  limit: number,
): ActivitySearchResult {
  const matches: ActivitySearchItem[] = [];
  for (const row of scannedRows) {
    if (row.matched === 1) {
      matches.push({
        id: row.id,
        date: row.date,
        time: row.time,
        title: row.title ?? '',
        points: row.points ?? 0,
        version: row.version ?? 1,
        context: row.context ?? '',
        description: row.description ?? '',
      });
      if (matches.length > limit) {
        break;
      }
    }
  }
  const page = matches.slice(0, limit);
  const totalPoints = page.reduce((sum, item) => sum + item.points, 0);
  let nextCursor: string | null = null;
  if (matches.length > limit) {
    const lastMatch = page.at(-1);
    nextCursor = lastMatch ? encodeEventCursor(lastMatch) : null;
  } else if (scannedRows.length === BOT_TEXT_SEARCH_CANDIDATE_LIMIT) {
    const lastScanned = scannedRows.at(-1);
    nextCursor = lastScanned ? encodeEventCursor(lastScanned) : null;
  }
  return {
    events: page,
    totalPoints,
    limit,
    nextCursor,
    snapshot,
    partial: nextCursor !== null,
    scanned: scannedRows.length,
    searchedRange: { from: range.from, to: range.to ?? null },
  };
}

function resolveTextSearchRange(
  from: string | undefined,
  to: string | undefined,
): { from: string; to: string | undefined } {
  if (from !== undefined) {
    return { from, to };
  }
  const effectiveTo = to ?? shiftIsoDate(civilIso(new Date()), 1);
  return {
    from: shiftIsoDate(effectiveTo, -BOT_TEXT_SEARCH_DEFAULT_DAYS),
    to: effectiveTo,
  };
}

// The authenticated account is bound once at construction.
// Query and mutation methods never accept an account selector from tool or request bodies.
export class BotStore {
  private readonly env: Pick<Env, 'DB'>;
  private readonly orm: ReturnType<typeof database>;

  readonly usage: Usage;
  readonly introductions: TelegramIntroductionStore;
  constructor(
    env: Env,
    private readonly userId: string,
    channel: 'telegram' | 'whatsapp' | 'discord' | 'shortcuts' = 'telegram',
  ) {
    this.usage = new Usage(env, userId, channel);
    this.introductions = new TelegramIntroductionStore(env, userId, channel);
    this.env = env;
    this.orm = database(env);
  }

  operationArguments(name: string, args: unknown): string {
    return JSON.stringify({ userId: this.userId, name, args });
  }
  async periodData(from: string, to: string, historyFrom: string, previousFrom: string) {
    const daily = userDailySummaries;
    const totals = this.orm
      .select({ date: daily.date, points: daily.points, count: daily.count })
      .from(daily)
      .where(and(eq(daily.user_id, this.userId), gte(daily.date, historyFrom), lte(daily.date, to)))
      .orderBy(asc(daily.date))
      .limit(BOT_PERIOD_SUMMARY_LIMIT);
    const single = from === to;
    const order = single ? asc : desc;
    const details = this.orm
      .select({
        date: events.date,
        time: events.time,
        points: events.points,
        title: events.title,
        context: sql<string>`substr(${events.context}, 1, 180)`,
        description: sql<string>`substr(${events.description}, 1, 120)`,
      })
      .from(events)
      .where(and(eq(events.user_id, this.userId), gte(events.date, from), lte(events.date, to)))
      .orderBy(order(events.date), order(events.time), order(events.id))
      .limit(BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    // Read the start of the preceding period first for like-for-like comparisons
    // early in a week or month. Never fetch historical notes or descriptions.
    const previous = this.orm
      .select({ date: events.date, title: events.title, points: events.points })
      .from(events)
      .where(
        and(eq(events.user_id, this.userId), gte(events.date, previousFrom), lt(events.date, from)),
      )
      .orderBy(asc(events.date), asc(events.time), asc(events.id))
      .limit(BOT_FIND_EVENTS_RANGE_MAX_LIMIT);
    const zone = this.orm
      .select({ timeZone: users.time_zone })
      .from(users)
      .where(eq(users.id, this.userId))
      .limit(1);
    const [summaries, activities, priorActivities, profile] = await this.orm.batch([
      totals,
      details,
      previous,
      zone,
    ]);
    return { summaries, activities, priorActivities, timeZone: profile[0]?.timeZone };
  }

  async readCalendarFormat() {
    const profile = await this.orm
      .select({ format: users.calendar_format })
      .from(users)
      .where(eq(users.id, this.userId))
      .get();
    return profile?.format;
  }

  readTarget() {
    return new TargetStore(this.env, this.userId).read();
  }
  updateTargetStatement(target: import('../../shared/targets.js').PointTarget) {
    return new TargetStore(this.env, this.userId).statement(target);
  }

  async readGuide(): Promise<StoredGuide> {
    const row = await this.orm
      .select()
      .from(userRubrics)
      .where(eq(userRubrics.user_id, this.userId))
      .get();
    if (!row) {
      fail('Guide not found.', 404);
    }
    return { version: row.version, ...parse(storedGuide, JSON.parse(row.document) as unknown) };
  }

  async createOrReadTurn(id: string, chatId: string, text: string): Promise<TurnRow> {
    await prepareSql(
      this.env,
      sql`
        INSERT INTO bot_turns(id, chat_id, user_id, user_text)
        SELECT ${id}, ${chatId}, ${this.userId}, ${text}
        FROM users
        WHERE id = ${this.userId}
        AND NOT EXISTS (SELECT 1 FROM expired_shortcut_keys WHERE id=${id} AND user_id=${this.userId})
        ON CONFLICT(id) DO NOTHING
      `,
    ).run();
    const turn = await this.orm.select().from(botTurns).where(eq(botTurns.id, id)).get();
    if (!turn) {
      const expired = await this.env.DB.prepare(
        'SELECT 1 FROM expired_shortcut_keys WHERE id=? AND user_id=?',
      )
        .bind(id, this.userId)
        .first();
      if (expired) {
        fail('The replay window for this request has expired.', 410);
      }
      fail('Account is not available.', 403);
    }
    if (turn.user_id !== this.userId || turn.chat_id !== chatId || turn.user_text !== text) {
      fail('Message conflict.', 409);
    }
    return turn;
  }

  async readTurn(id: string): Promise<TurnRow | null> {
    const turn = await this.orm
      .select()
      .from(botTurns)
      .where(and(eq(botTurns.id, id), eq(botTurns.user_id, this.userId)))
      .get();
    return turn ?? null;
  }

  readThreads(chatId: string): Promise<ThreadRow[]> {
    return this.orm
      .select()
      .from(botThreads)
      .where(and(eq(botThreads.user_id, this.userId), eq(botThreads.chat_id, chatId)))
      .orderBy(desc(botThreads.updated_at), desc(botThreads.id))
      .limit(8)
      .all();
  }

  async readLatestRecentThread(chatId: string): Promise<ThreadRow | null> {
    const thread = await this.orm
      .select()
      .from(botThreads)
      .where(
        and(
          eq(botThreads.user_id, this.userId),
          eq(botThreads.chat_id, chatId),
          gte(botThreads.updated_at, sql`datetime('now', '-1 day')`),
        ),
      )
      .orderBy(desc(botThreads.updated_at), desc(botThreads.id))
      .limit(1)
      .get();
    return thread ?? null;
  }

  async readRecentReplies(
    threadId: string,
    excludeTurnId: string,
    limit: number,
  ): Promise<TurnMessageSummary[]> {
    const results = await this.orm
      .select({ user_text: botTurns.user_text, reply: botTurns.reply })
      .from(botTurns)
      .where(
        and(
          eq(botTurns.user_id, this.userId),
          eq(botTurns.thread_id, threadId),
          isNotNull(botTurns.reply),
          ne(botTurns.id, excludeTurnId),
        ),
      )
      .orderBy(desc(sql`rowid`))
      .limit(limit)
      .all();
    return results
      .flatMap((row) =>
        row.reply === null ? [] : [{ user_text: row.user_text, reply: row.reply }],
      )
      .reverse();
  }

  private async resolveThreadId(turn: TurnRow, requestedThreadId: string | null | undefined) {
    if (turn.user_id !== this.userId) {
      fail('Message not found.', 404);
    }
    const targetId = requestedThreadId || turn.id;
    const existing = await this.orm
      .select()
      .from(botThreads)
      .where(eq(botThreads.id, targetId))
      .get();
    if (existing && (existing.chat_id !== turn.chat_id || existing.user_id !== this.userId)) {
      fail('Invalid thread.', 403);
    }
    if (requestedThreadId && !existing) {
      fail('Thread not found.', 404);
    }
    return targetId;
  }

  async bindTurnToThread(
    turn: TurnRow,
    requestedThreadId: string | null | undefined,
    language: string,
    productHelp = false,
    calendarLookup = false,
  ): Promise<void> {
    const targetId = await this.resolveThreadId(turn, requestedThreadId);
    const pendingTurn = and(
      eq(botTurns.id, turn.id),
      eq(botTurns.user_id, this.userId),
      eq(botTurns.chat_id, turn.chat_id),
      isNull(botTurns.thread_id),
    );
    const canBind = exists(
      this.orm
        .select({ one: sql`1` })
        .from(botTurns)
        .where(pendingTurn),
    );
    const routing = JSON.stringify({
      inScope: true,
      threadId: targetId,
      language,
      productHelp,
      calendarLookup,
    });
    const ownedThread = exists(
      this.orm
        .select({ one: sql`1` })
        .from(botThreads)
        .where(
          and(
            eq(botThreads.id, targetId),
            eq(botThreads.user_id, this.userId),
            eq(botThreads.chat_id, turn.chat_id),
          ),
        ),
    );
    const results = await this.env.DB.batch([
      prepareSql(
        this.env,
        sql`
          INSERT INTO bot_threads(id, chat_id, language, user_id)
          SELECT ${targetId}, ${turn.chat_id}, ${language}, ${this.userId}
          WHERE ${canBind}
          ON CONFLICT(id) DO NOTHING
        `,
      ),
      prepareSql(
        this.env,
        this.orm
          .update(botThreads)
          .set({ language, updated_at: sql`CURRENT_TIMESTAMP` })
          .where(
            and(
              eq(botThreads.id, targetId),
              eq(botThreads.user_id, this.userId),
              eq(botThreads.chat_id, turn.chat_id),
              canBind,
            ),
          ),
      ),
      prepareSql(
        this.env,
        this.orm
          .update(botTurns)
          .set({ thread_id: targetId, routing })
          .where(and(pendingTurn, ownedThread)),
      ),
    ]);
    if ((results[2]?.meta.changes ?? 0) === 0) {
      const committed = await this.readTurn(turn.id);
      if (!committed) {
        fail('Message not found.', 404);
      }
      if (!committed.thread_id) {
        fail('Invalid thread.', 403);
      }
    }
  }

  async readRoutedThread(turnId: string): Promise<ThreadRow | null> {
    const row = await this.orm
      .select({ thread: botThreads })
      .from(botTurns)
      .innerJoin(
        botThreads,
        and(
          eq(botThreads.id, botTurns.thread_id),
          eq(botThreads.user_id, this.userId),
          eq(botThreads.chat_id, botTurns.chat_id),
        ),
      )
      .where(and(eq(botTurns.id, turnId), eq(botTurns.user_id, this.userId)))
      .get();
    return row?.thread ?? null;
  }

  async updateThreadSummary(threadId: string, summary: string): Promise<void> {
    await this.orm
      .update(botThreads)
      .set({ summary, updated_at: sql`CURRENT_TIMESTAMP` })
      .where(and(eq(botThreads.id, threadId), eq(botThreads.user_id, this.userId)))
      .run();
  }

  async updateTurnState(update: TurnStateUpdate): Promise<boolean> {
    const result = await this.orm
      .update(botTurns)
      .set({
        state: JSON.stringify(update.state),
        reply: sql`COALESCE(${update.reply ?? null}, ${botTurns.reply})`,
        delivered: sql`MAX(${botTurns.delivered}, ${update.delivered ? 1 : 0})`,
        memory_saved: sql`MAX(${botTurns.memory_saved}, ${update.memorySaved ? 1 : 0})`,
      })
      .where(and(eq(botTurns.id, update.id), eq(botTurns.user_id, this.userId)))
      .run();
    return result.meta.changes > 0;
  }

  async readOperation(operationId: string): Promise<BotOperationRecord | null> {
    const row = await this.orm
      .select({ arguments: botOperations.arguments, result: botOperations.result })
      .from(botOperations)
      .where(eq(botOperations.id, operationId))
      .get();
    return row ?? null;
  }

  async findActivities(query: ActivitySearchQuery): Promise<ActivitySearchResult> {
    if (query.from && query.to && query.from > query.to) {
      fail('Invalid date range.');
    }
    const cursorKey = query.cursor ? decodeEventCursor(query.cursor) : null;
    if (query.cursor && !cursorKey) {
      fail('Invalid cursor.');
    }
    if (query.cursor && query.snapshot === undefined) {
      fail('Snapshot is required when using a cursor.');
    }
    const limit = resolveFindEventsLimit(query.from, query.to, query.limit);
    const term = (query.query ?? '').trim();
    if (!term) {
      return this.findActivitiesByRange(
        query.from,
        query.to,
        limit,
        cursorKey ?? undefined,
        query.snapshot,
      );
    }
    if (cursorKey && query.from === undefined) {
      fail('Continue text searches with searchedRange.from from the previous page.');
    }
    return this.findActivitiesByText(
      term,
      query.from,
      query.to,
      limit,
      cursorKey ?? undefined,
      query.snapshot,
    );
  }

  private async findActivitiesByRange(
    from: string | undefined,
    to: string | undefined,
    limit: number,
    cursor: EventCursorKey | undefined,
    expectedSnapshot: number | undefined,
  ): Promise<ActivitySearchResult> {
    const [revisions, rows] = await this.orm.batch([
      this.orm
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, this.userId)),
      this.orm
        .select({
          id: events.id,
          date: events.date,
          time: events.time,
          title: events.title,
          points: events.points,
          version: events.version,
          context: sql<string>`substr(${events.context}, 1, 500)`,
          description: sql<string>`substr(${events.description}, 1, 1000)`,
        })
        .from(events)
        .where(eventsKeysetWhere(this.userId, { from, to, cursor }))
        .orderBy(desc(events.date), desc(events.time), desc(events.id))
        .limit(limit + 1),
    ]);
    const snapshot = this.requireMatchingSnapshot(revisions[0]?.version, expectedSnapshot);
    const page = rows.slice(0, limit);
    const totalPoints = page.reduce((sum, item) => sum + item.points, 0);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last ? encodeEventCursor(last) : null;
    return {
      events: page,
      totalPoints,
      limit,
      nextCursor,
      snapshot,
      partial: nextCursor !== null,
      scanned: page.length,
      searchedRange: { from: from ?? null, to: to ?? null },
    };
  }

  private async findActivitiesByText(
    term: string,
    from: string | undefined,
    to: string | undefined,
    limit: number,
    cursor: EventCursorKey | undefined,
    expectedSnapshot: number | undefined,
  ): Promise<ActivitySearchResult> {
    const range = resolveTextSearchRange(from, to);
    const pattern = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    const candidates = this.orm
      .select({
        id: events.id,
        date: events.date,
        time: events.time,
        title: events.title,
        points: events.points,
        version: events.version,
        context: events.context,
        description: events.description,
        matched:
          sql<number>`(${events.title} LIKE ${pattern} ESCAPE char(92) OR ${events.context} LIKE ${pattern} ESCAPE char(92) OR ${events.description} LIKE ${pattern} ESCAPE char(92))`.as(
            'matched',
          ),
      })
      .from(events)
      .where(eventsKeysetWhere(this.userId, { from: range.from, to: range.to, cursor }))
      .orderBy(desc(events.date), desc(events.time), desc(events.id))
      .limit(BOT_TEXT_SEARCH_CANDIDATE_LIMIT)
      .as('candidates');
    const [revisions, scannedRows] = await this.orm.batch([
      this.orm
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, this.userId)),
      this.orm
        .select({
          id: candidates.id,
          date: candidates.date,
          time: candidates.time,
          matched: candidates.matched,
          title: sql<
            string | null
          >`CASE WHEN ${candidates.matched} THEN ${candidates.title} ELSE NULL END`,
          points: sql<
            number | null
          >`CASE WHEN ${candidates.matched} THEN ${candidates.points} ELSE NULL END`,
          version: sql<
            number | null
          >`CASE WHEN ${candidates.matched} THEN ${candidates.version} ELSE NULL END`,
          context: sql<
            string | null
          >`CASE WHEN ${candidates.matched} THEN substr(${candidates.context}, 1, 500) ELSE NULL END`,
          description: sql<
            string | null
          >`CASE WHEN ${candidates.matched} THEN substr(${candidates.description}, 1, 1000) ELSE NULL END`,
        })
        .from(candidates),
    ]);
    const snapshot = this.requireMatchingSnapshot(revisions[0]?.version, expectedSnapshot);
    return summarizeScannedMatches(scannedRows, snapshot, range, limit);
  }

  private requireMatchingSnapshot(
    version: number | undefined,
    expectedSnapshot: number | undefined,
  ): number {
    if (version === undefined) {
      fail('Account is unavailable.', 404);
    }
    if (expectedSnapshot !== undefined && expectedSnapshot !== version) {
      fail('Calendar changed. Refresh and try again.', 409);
    }
    return version;
  }

  async readActivity(id: string): Promise<Activity | null> {
    const activity = await this.orm
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.user_id, this.userId)))
      .get();
    return activity ?? null;
  }

  updateGuideStatement(document: Guide, version: number) {
    return prepareSql(this.env, guideUpdate(this.orm, this.userId, document, version));
  }
  insertActivityForGuideStatement(id: string, activity: EventInput, guideVersion: number) {
    return prepareSql(this.env, eventInsert(this.userId, id, activity, guideVersion));
  }
  updateActivityStatement(id: string, version: number, activity: EventInput) {
    return prepareSql(this.env, eventUpdate(this.orm, this.userId, id, version, activity));
  }
  deleteActivityStatement(id: string, version: number) {
    return prepareSql(this.env, eventDelete(this.orm, this.userId, id, version));
  }

  updateTimeZoneStatement(timeZone: string): D1PreparedStatement {
    return prepareSql(
      this.env,
      this.orm.update(users).set({ time_zone: timeZone }).where(eq(users.id, this.userId)),
    );
  }

  private verifyOperationReceipt(record: BotOperationRecord, argumentsText: string): unknown {
    if (record.arguments !== argumentsText) {
      fail('Conflicting repeated tool call.', 409);
    }
    return JSON.parse(record.result) as unknown;
  }

  async commitOperation(
    operationId: string,
    argumentsText: string,
    plan: WritePlan,
    turnId?: string,
  ): Promise<unknown> {
    // Mutation and receipt share a transaction, so retrying cannot apply it twice.
    const resultJson = JSON.stringify(plan.result);
    const receipt = prepareSql(
      this.env,
      sql`
        INSERT INTO bot_operations(id, arguments, result,turn_id)
        SELECT ${operationId}, ${argumentsText}, ${resultJson},${turnId ?? null}
        WHERE changes() > 0
      `,
    );
    try {
      const results = await this.env.DB.batch([
        plan.mutation,
        receipt,
        ...(plan.addition ? this.usage.additions() : []),
      ]);
      if ((results[1]?.meta.changes ?? 0) > 0) {
        return JSON.parse(resultJson) as unknown;
      }
    } catch (error) {
      const winner = await this.readOperation(operationId);
      if (winner) {
        return this.verifyOperationReceipt(winner, argumentsText);
      }
      throw error;
    }
    const saved = await this.readOperation(operationId);
    if (!saved) {
      fail('Data changed. Read the record again before retrying.', 409);
    }
    return this.verifyOperationReceipt(saved, argumentsText);
  }
}
