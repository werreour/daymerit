import type { SQLiteSelect } from 'drizzle-orm/sqlite-core';
import { and, asc, desc, eq, gte, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { WeekStart } from '../../shared/calendar-format.js';
import {
  calendarMonthRange,
  decodeEventCursor,
  encodeEventCursor,
  type EventCursorKey,
  type CalendarOverview,
  type EventsPage,
} from '../../shared/calendar-api.js';
import { fail, failCode } from '../../shared/errors.js';
import { calendarMonth, type ActivityListQuery } from '../core/calendar-input.js';
import type { Activity } from '../core/types.js';
import type { database } from './orm/client.js';
import { events, userDailySummaries, calendarMonths, users } from './orm/schema.js';
import {
  BOT_FIND_EVENTS_RANGE_MAX_LIMIT,
  BOT_PERIOD_SUMMARY_LIMIT,
  BOT_TEXT_SEARCH_CANDIDATE_LIMIT,
  resolveFindEventsLimit,
  resolveTextSearchRange,
  summarizeScannedMatches,
  type ActivitySearchQuery,
  type ActivitySearchResult,
} from './activity-search.js';
interface EventsRangeBounds {
  from?: string | undefined;
  to?: string | undefined;
  cursor?: EventCursorKey | undefined;
}

// Use just the tighter upper bound. An extra date predicate can prevent a
// direct seek on (user_id, date DESC, time DESC, id DESC) for deep pages.
function upperBound({ cursor, to }: EventsRangeBounds): SQL | undefined {
  if (to !== undefined && (!cursor || cursor.date > to)) {
    return lte(events.date, to);
  }
  if (cursor) {
    return sql`(${events.date}, ${events.time}, ${events.id}) < (${cursor.date}, ${cursor.time}, ${cursor.id})`;
  }
}

function eventsKeysetWhere(userId: string, bounds: EventsRangeBounds) {
  return and(
    eq(events.user_id, userId),
    bounds.from === undefined ? undefined : gte(events.date, bounds.from),
    upperBound(bounds),
  );
}

function cursorFor(query: Pick<ActivityListQuery, 'cursor' | 'snapshot'>) {
  const cursorKey = query.cursor ? decodeEventCursor(query.cursor) : null;
  if (query.cursor && !cursorKey) {
    failCode('CALENDAR_CHANGED', 400, undefined, 'Invalid cursor.');
  }
  if (query.cursor && query.snapshot === undefined) {
    fail('Snapshot is required when using a cursor.');
  }
  return cursorKey ?? undefined;
}

const preview = {
  id: events.id,
  date: events.date,
  time: events.time,
  title: events.title,
  points: events.points,
  version: events.version,
  context: sql<string>`substr(${events.context}, 1, 500)`,
  description: sql<string>`substr(${events.description}, 1, 1000)`,
};

function pageOf<T extends EventCursorKey>(rows: T[], limit: number, snapshot: number) {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    events: page,
    nextCursor: rows.length > limit && last ? encodeEventCursor(last) : null,
    snapshot,
  };
}

export class CalendarReader {
  constructor(
    private readonly orm: ReturnType<typeof database>,
    private readonly userId: string,
  ) {}

  private revision() {
    return this.orm
      .select({ version: users.calendar_revision })
      .from(users)
      .where(eq(users.id, this.userId));
  }
  async readRevision() {
    const revision = await this.revision().get();
    return revision?.version;
  }

  private ordered<T extends SQLiteSelect>(query: T, bounds: EventsRangeBounds, limit: number) {
    return query
      .where(eventsKeysetWhere(this.userId, bounds))
      .orderBy(desc(events.date), desc(events.time), desc(events.id))
      .limit(limit);
  }

  async listActivities(query: ActivityListQuery): Promise<EventsPage> {
    const bounds = { from: query.from, to: query.to, cursor: cursorFor(query) };
    const [revisions, rows] = await this.orm.batch([
      this.revision(),
      this.ordered(this.orm.select().from(events).$dynamic(), bounds, query.limit + 1),
    ]);
    const snapshot = this.requireMatchingSnapshot(revisions[0]?.version, query.snapshot);
    return pageOf(rows, query.limit, snapshot);
  }
  private requireMatchingSnapshot(
    version: number | undefined,
    expectedSnapshot: number | undefined,
  ): number {
    if (version === undefined) {
      failCode('ACCOUNT_UNAVAILABLE', 404, undefined, 'Account is unavailable.');
    }
    if (expectedSnapshot !== undefined && expectedSnapshot !== version) {
      failCode('CALENDAR_CHANGED', 409);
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

  async readOverview(
    requestedMonth: string,
    weekStart: WeekStart = 'monday',
  ): Promise<CalendarOverview> {
    const month = calendarMonth(requestedMonth);
    const range = calendarMonthRange(month, weekStart);
    // Revision and summary rollups share one D1 batch for a consistent snapshot.
    const [revisions, days, monthRows] = await this.orm.batch([
      this.revision(),
      this.orm
        .select({
          date: userDailySummaries.date,
          points: userDailySummaries.points,
          count: userDailySummaries.count,
        })
        .from(userDailySummaries)
        .where(
          and(
            eq(userDailySummaries.user_id, this.userId),
            gte(userDailySummaries.date, range.from),
            lte(userDailySummaries.date, range.to),
          ),
        )
        .orderBy(asc(userDailySummaries.date)),
      this.orm
        .select({ month: calendarMonths.month })
        .from(calendarMonths)
        .where(eq(calendarMonths.user_id, this.userId))
        .orderBy(asc(calendarMonths.month)),
    ]);
    return {
      month,
      days,
      months: monthRows.map((row) => row.month),
      snapshot: this.requireMatchingSnapshot(revisions[0]?.version, undefined),
    };
  }

  async findActivities(query: ActivitySearchQuery): Promise<ActivitySearchResult> {
    if (query.from && query.to && query.from > query.to) {
      fail('Invalid date range.');
    }
    const cursorKey = cursorFor(query);
    const limit = resolveFindEventsLimit(query.from, query.to, query.limit);
    const term = (query.query ?? '').trim();
    if (!term) {
      const bounds = { from: query.from, to: query.to, cursor: cursorKey };
      const [revisions, rows] = await this.orm.batch([
        this.revision(),
        this.ordered(this.orm.select(preview).from(events).$dynamic(), bounds, limit + 1),
      ]);
      const snapshot = this.requireMatchingSnapshot(revisions[0]?.version, query.snapshot);
      const page = pageOf(rows, limit, snapshot);
      return {
        ...page,
        limit,
        totalPoints: page.events.reduce((sum, item) => sum + item.points, 0),
        partial: page.nextCursor !== null,
        scanned: page.events.length,
        searchedRange: { from: query.from ?? null, to: query.to ?? null },
      };
    }
    if (cursorKey && query.from === undefined) {
      fail('Continue text searches with searchedRange.from from the previous page.');
    }
    return this.findActivitiesByText(term, query.from, query.to, limit, cursorKey, query.snapshot);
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
    const selection = this.orm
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
      .$dynamic();
    const candidates = this.ordered(
      selection,
      { ...range, cursor },
      BOT_TEXT_SEARCH_CANDIDATE_LIMIT,
    ).as('candidates');
    const [revisions, scannedRows] = await this.orm.batch([
      this.revision(),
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
}
