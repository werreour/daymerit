import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  CALENDAR_PAGE_DEFAULT_LIMIT,
  calendarMonthRange,
  decodeEventCursor,
  encodeEventCursor,
  type CalendarOverview,
  type EventsPage,
} from '../../shared/calendar-api.js';
import { fail } from '../../shared/errors.js';
import { validateDocument } from '../../shared/rubric.js';
import { storedGuide, parse, type EventInput, type Guide } from '../../shared/schemas.js';
import {
  activityFields,
  calendarMonth,
  validateActivity,
  type ActivityCreate,
  type ActivityEdit,
  type ActivityListQuery,
  type ActivityVersion,
  type GuideUpdate,
} from '../core/calendar-input.js';
import type { Activity, Env } from '../core/types.js';
import { eventsKeysetWhere } from '../models/events-query.js';
import { database, prepareSql } from '../models/orm/client.js';
import { TargetStore } from '../models/targets.js';
import type { PointTarget } from '../../shared/targets.js';
import {
  events,
  userDailySummaries,
  userMonthlySummaries,
  userRevisions,
  userRubrics,
  users,
} from '../models/orm/schema.js';

export const ACTIVITY_PAGE_SIZE = CALENDAR_PAGE_DEFAULT_LIMIT;

// The authenticated account is bound once. Query and mutation methods cannot
// accept an account selector from request bodies or model tool arguments.
export class Calendar {
  private readonly env: Pick<Env, 'DB'>;
  private readonly db: ReturnType<typeof database>;

  constructor(
    env: Env,
    private readonly userId: string,
  ) {
    this.env = env;
    this.db = database(env);
  }

  async getGuide() {
    const stored = await this.storedGuide();
    if (!stored) {
      fail('Guide not found.', 404);
    }
    const document = parse(storedGuide, JSON.parse(stored.document));
    return { ...document, version: stored.version, updatedAt: stored.updated_at };
  }
  async getPreferences() {
    const user = await this.db
      .select({ language: users.language, timeZone: users.time_zone })
      .from(users)
      .where(eq(users.id, this.userId))
      .get();
    if (!user) {
      fail('Account not found.', 404);
    }
    return { ...user, target: await new TargetStore(this.env, this.userId).read() };
  }
  async setPointTarget(input: PointTarget) {
    return new TargetStore(this.env, this.userId).save(input);
  }

  async saveGuide(input: GuideUpdate) {
    validateDocument(input.document);
    const updated = await this.writeGuide(input.document, input.version);
    if (!updated) {
      fail('Guide has changed. Read it again.', 409);
    }
    return { ...input.document, version: input.version + 1 };
  }

  async getActivity(id: string): Promise<Activity> {
    const activity = await this.storedActivity(id);
    if (!activity) {
      fail('Activity not found.', 404);
    }
    return activity;
  }

  async createActivity(input: ActivityCreate): Promise<Activity> {
    const activity = validateActivity(input);
    const id = input.id ?? crypto.randomUUID();
    const inserted = await this.insertActivity(id, activity);
    if (inserted) {
      return inserted;
    }
    const saved = await this.storedActivity(id);
    if (!saved) {
      const account = await this.storedAccount();
      if (!account) {
        fail('Account is not available.', 403);
      }
      fail('ID already belongs to a different activity.', 409);
    }
    if (activityFields.some((field) => saved[field] !== activity[field])) {
      fail('ID already belongs to a different activity.', 409);
    }
    return saved;
  }

  async updateActivity(input: ActivityEdit): Promise<Activity> {
    const existing = await this.getActivity(input.id);
    const activity = validateActivity({ ...existing, ...input.changes });
    const updated = await this.writeActivity(input.id, input.version, activity);
    if (!updated) {
      fail('Activity has changed. Read it again.', 409);
    }
    return updated;
  }

  async deleteActivity({ id, version }: ActivityVersion) {
    const existing = await this.getActivity(id);
    if (!Number.isInteger(version) || version < 1) {
      fail('Current activity version required.');
    }
    const deleted = await this.removeActivity(id, version);
    if (!deleted) {
      fail('Activity has changed. Read it again.', 409);
    }
    return { ok: true, date: existing.date };
  }

  async readOverview(requestedMonth: string): Promise<CalendarOverview> {
    const month = calendarMonth(requestedMonth);
    const range = calendarMonthRange(month);
    // Revision and summary rollups share one D1 batch for a consistent snapshot.
    const [revisions, days, monthRows] = await this.db.batch([
      this.db
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, this.userId)),
      this.db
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
      this.db
        .select({ month: userMonthlySummaries.month })
        .from(userMonthlySummaries)
        .where(eq(userMonthlySummaries.user_id, this.userId))
        .orderBy(asc(userMonthlySummaries.month)),
    ]);
    const snapshot = revisions[0]?.version;
    if (snapshot === undefined) {
      fail('Account is unavailable.', 404);
    }
    return {
      month,
      days,
      months: monthRows.map((row) => row.month),
      snapshot,
    };
  }

  async listActivities(query: ActivityListQuery): Promise<EventsPage> {
    const cursorKey = query.cursor ? decodeEventCursor(query.cursor) : null;
    if (query.cursor && !cursorKey) {
      fail('Invalid cursor.');
    }
    if (query.cursor && query.snapshot === undefined) {
      fail('Snapshot is required when using a cursor.');
    }
    // Revision and rows share one D1 batch for a consistent keyset snapshot.
    const [revisions, rows] = await this.db.batch([
      this.db
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, this.userId)),
      this.db
        .select()
        .from(events)
        .where(
          eventsKeysetWhere(this.userId, {
            from: query.from,
            to: query.to,
            cursor: cursorKey ?? undefined,
          }),
        )
        .orderBy(desc(events.date), desc(events.time), desc(events.id))
        .limit(query.limit + 1),
    ]);
    const snapshot = revisions[0]?.version;
    if (snapshot === undefined) {
      fail('Account is unavailable.', 404);
    }
    if (query.snapshot !== undefined && query.snapshot !== snapshot) {
      fail('Calendar changed. Refresh and try again.', 409);
    }
    const pageEvents = rows.slice(0, query.limit);
    const last = pageEvents.at(-1);
    return {
      events: pageEvents,
      nextCursor: rows.length > query.limit && last ? encodeEventCursor(last) : null,
      snapshot,
    };
  }

  guideCacheTag(version: number): string {
    return JSON.stringify(`rubric-${this.userId}-${version}`);
  }

  overviewCacheTag(month: string, revision: number): string {
    return JSON.stringify(`calendar-${this.userId}-${month}-${revision}`);
  }

  eventsCacheTag(params: {
    from?: string | undefined;
    to?: string | undefined;
    limit: number;
    revision: number;
  }): string {
    return JSON.stringify(
      `events-${this.userId}-${params.from ?? ''}-${params.to ?? ''}-${params.limit}-${params.revision}`,
    );
  }

  async readRevision(): Promise<number | undefined> {
    const revision = await this.db
      .select({ version: userRevisions.version })
      .from(userRevisions)
      .where(eq(userRevisions.user_id, this.userId))
      .get();
    return revision?.version;
  }

  private storedGuide() {
    return this.db.select().from(userRubrics).where(eq(userRubrics.user_id, this.userId)).get();
  }

  private async writeGuide(document: Guide, version: number): Promise<boolean> {
    const result = await this.db
      .update(userRubrics)
      .set({
        document: JSON.stringify(document),
        version: sql`${userRubrics.version} + 1`,
        updated_at: sql`CURRENT_TIMESTAMP`,
      })
      .where(and(eq(userRubrics.user_id, this.userId), eq(userRubrics.version, version)))
      .run();
    return result.meta.changes > 0;
  }

  private storedAccount() {
    return this.db.select({ id: users.id }).from(users).where(eq(users.id, this.userId)).get();
  }

  private storedActivity(id: string) {
    return this.db.select().from(events).where(this.ownedActivity(id)).get();
  }

  private async insertActivity(id: string, activity: EventInput): Promise<Activity | undefined> {
    // Gate insertion on an existing users row so an adopted/deleted account cannot receive ghost events.
    const row = await prepareSql(
      this.env,
      sql`
        INSERT INTO events(id, date, time, title, points, context, description, user_id)
        SELECT
          ${id}, ${activity.date}, ${activity.time}, ${activity.title},
          ${activity.points}, ${activity.context}, ${activity.description}, ${this.userId}
        FROM users
        WHERE id = ${this.userId}
        ON CONFLICT(user_id, id) DO NOTHING
        RETURNING *
      `,
    ).first<Activity>();
    return row ?? undefined;
  }

  private writeActivity(id: string, version: number, activity: EventInput) {
    return this.db
      .update(events)
      .set({
        ...activity,
        version: sql`${events.version} + 1`,
        updated_at: sql`CURRENT_TIMESTAMP`,
      })
      .where(and(this.ownedActivity(id), eq(events.version, version)))
      .returning()
      .get();
  }

  private async removeActivity(id: string, version: number): Promise<boolean> {
    const result = await this.db
      .delete(events)
      .where(and(this.ownedActivity(id), eq(events.version, version)))
      .run();
    return result.meta.changes > 0;
  }

  private ownedActivity(id: string) {
    return and(eq(events.user_id, this.userId), eq(events.id, id));
  }
}
