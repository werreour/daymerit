import type { WeekStart } from '../../shared/calendar-format.js';
import { Usage } from '../models/usage.js';
import {
  guideUpdate,
  insertIfAbsent,
  eventUpdate,
  eventDelete,
} from '../models/calendar-writes.js';
import { eq } from 'drizzle-orm';
import { failCode } from '../../shared/errors.js';
import { validateDocument } from '../../shared/rubric.js';
import { guide, parse, type EventInput, type Guide } from '../../shared/schemas.js';
import {
  activityFields,
  prepareActivityEdit,
  validateActivity,
  type ActivityCreate,
  type ActivityEdit,
  type ActivityListQuery,
  type ActivityVersion,
  type GuideUpdate,
} from '../core/calendar-input.js';
import type { Activity, Env } from '../core/types.js';
import { CalendarReader } from '../models/events-query.js';
import { database } from '../models/orm/client.js';
import {
  calendarFields,
  targetFields,
  calendarFormat,
  targetSettings,
} from '../models/orm/user-fields.js';
import { TargetStore } from '../models/targets.js';
import type { PointTarget } from '../../shared/targets.js';
import { userRubrics, users } from '../models/orm/schema.js';

// The authenticated account is bound once. Query and mutation methods cannot
// accept an account selector from request bodies or model tool arguments.
export class Calendar {
  private readonly env: Pick<Env, 'DB'>;
  private readonly db: ReturnType<typeof database>;

  readonly usage: Usage;
  private readonly reader: CalendarReader;
  constructor(
    env: Env,
    readonly userId: string,
    channel: 'web' | 'mcp' = 'web',
  ) {
    this.usage = new Usage(env, userId, channel);
    this.env = env;
    this.db = database(env);
    this.reader = new CalendarReader(this.db, userId);
  }

  async getGuide() {
    const stored = await this.storedGuide();
    if (!stored) {
      failCode('CALENDAR_CHANGED', 404, undefined, 'Guide not found.');
    }
    const document = parse(guide, JSON.parse(stored.document));
    return { ...document, version: stored.version, updatedAt: stored.updated_at };
  }
  async getPreferences() {
    const user = await this.db
      .select({
        language: users.language,
        timeZone: users.time_zone,
        ...calendarFields,
        ...targetFields,
      })
      .from(users)
      .where(eq(users.id, this.userId))
      .get();
    if (!user) {
      failCode('ACCOUNT_UNAVAILABLE', 404, undefined, 'Account not found.');
    }
    return {
      language: user.language,
      timeZone: user.timeZone,
      calendarFormat: calendarFormat(user),
      target: targetSettings(user),
    };
  }
  async setPointTarget(input: PointTarget) {
    return new TargetStore(this.env, this.userId).save(input);
  }

  async saveGuide(input: GuideUpdate) {
    validateDocument(input.document);
    const updated = await this.writeGuide(input.document, input.version);
    if (!updated) {
      failCode('GUIDE_CHANGED', 409);
    }
    return { ...input.document, version: input.version + 1 };
  }

  async getActivity(id: string): Promise<Activity> {
    const activity = await this.reader.readActivity(id);
    if (!activity) {
      failCode('EVENT_MISSING', 404);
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
    const saved = await this.reader.readActivity(id);
    if (!saved) {
      const account = await this.storedAccount();
      if (!account) {
        failCode('ACCOUNT_UNAVAILABLE', 403);
      }
      failCode('CALENDAR_CHANGED', 409, undefined, 'ID already belongs to a different activity.');
    }
    if (activityFields.some((field) => saved[field] !== activity[field])) {
      failCode('CALENDAR_CHANGED', 409, undefined, 'ID already belongs to a different activity.');
    }
    return saved;
  }

  async updateActivity(input: ActivityEdit): Promise<Activity> {
    const existing = await this.getActivity(input.id);
    if (existing.version !== input.version) {
      failCode('EVENT_CHANGED', 409);
    }
    const activity = prepareActivityEdit(existing, input.changes);
    const updated = await eventUpdate(
      this.db,
      this.userId,
      input.id,
      input.version,
      activity,
      existing,
    )
      .returning()
      .get();
    if (!updated) {
      failCode('EVENT_CHANGED', 409);
    }
    return updated;
  }

  async deleteActivity({ id, version }: ActivityVersion) {
    const existing = await this.getActivity(id);
    if (!Number.isInteger(version) || version < 1) {
      failCode('CALENDAR_CHANGED', 400, undefined, 'Current activity version required.');
    }
    const deleted = await this.removeActivity(id, version);
    if (!deleted) {
      failCode('EVENT_CHANGED', 409);
    }
    return { ok: true, date: existing.date };
  }

  readOverview(month: string, weekStart: WeekStart = 'monday') {
    return this.reader.readOverview(month, weekStart);
  }
  listActivities(query: ActivityListQuery) {
    return this.reader.listActivities(query);
  }
  readRevision() {
    return this.reader.readRevision();
  }

  private storedGuide() {
    return this.db.select().from(userRubrics).where(eq(userRubrics.user_id, this.userId)).get();
  }

  private async writeGuide(document: Guide, version: number): Promise<boolean> {
    const result = await guideUpdate(this.db, this.userId, document, version).run();
    return result.meta.changes > 0;
  }

  private storedAccount() {
    return this.db.select({ id: users.id }).from(users).where(eq(users.id, this.userId)).get();
  }

  private async insertActivity(id: string, activity: EventInput): Promise<Activity | undefined> {
    // Gate insertion on an existing users row so an adopted/deleted account cannot receive ghost events.
    const insert = insertIfAbsent(this.db, this.userId, id, activity);
    const additions = this.usage.additions();
    if (!additions.length) {
      return insert.get();
    }
    const [result] = await this.db.batch([insert, ...additions]);
    return result[0];
  }
  private async removeActivity(id: string, version: number) {
    const result = await eventDelete(this.db, this.userId, id, version).run();
    return result.meta.changes > 0;
  }
}
