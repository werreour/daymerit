import { and, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import type { EventCursorKey } from '../../shared/calendar-api.js';
import { events } from './orm/schema.js';

export interface EventsRangeBounds {
  from?: string | undefined;
  to?: string | undefined;
  cursor?: EventCursorKey | undefined;
}

// Builds a keyset predicate aligned with events_user_date_time_id(user_id, date DESC, time DESC, id DESC).
// When cursor.date <= to, omitting redundant date <= to allows SQLite to seek directly to (date, time, id).
export function eventsKeysetWhere(userId: string, bounds: EventsRangeBounds): SQL {
  const predicates: SQL[] = [eq(events.user_id, userId)];
  if (bounds.from !== undefined) {
    predicates.push(gte(events.date, bounds.from));
  }
  if (bounds.cursor !== undefined) {
    if (bounds.to !== undefined && bounds.cursor.date > bounds.to) {
      predicates.push(lte(events.date, bounds.to));
    } else {
      predicates.push(
        sql`(${events.date}, ${events.time}, ${events.id}) < (${bounds.cursor.date}, ${bounds.cursor.time}, ${bounds.cursor.id})`,
      );
    }
  } else if (bounds.to !== undefined) {
    predicates.push(lte(events.date, bounds.to));
  }
  return and(...predicates) as SQL;
}
