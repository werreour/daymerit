import { addDays, startOfWeek, clippedCivilIso, isCivilMonth, monthBounds } from './civil-date.js';
import type { WeekStart } from './calendar-format.js';
import { z } from 'zod';
import { encodeCursor, decodeCursor, MAX_CURSOR_LENGTH } from './cursor.js';
import { eventFields, eventInput } from './schemas.js';

export const CALENDAR_PAGE_DEFAULT_LIMIT = 50;
export const CALENDAR_PAGE_MAX_LIMIT = 100;
export const MAX_EVENT_CURSOR_LENGTH = MAX_CURSOR_LENGTH;

export const isoDateSchema = eventFields.date;
export const calendarMonthSchema = z.string().refine(isCivilMonth, 'Invalid month.');

const wireCursorPayloadSchema = z.strictObject({
  d: isoDateSchema,
  t: eventFields.time,
  i: z.string().min(1).max(128),
});

export interface EventCursorKey {
  date: string;
  time: string;
  id: string;
}

export function encodeEventCursor(key: EventCursorKey): string {
  const payload = wireCursorPayloadSchema.parse({ d: key.date, t: key.time, i: key.id });
  return encodeCursor(payload);
}

export function decodeEventCursor(value: string): EventCursorKey | null {
  const payload = decodeCursor(value, wireCursorPayloadSchema);
  return payload ? { date: payload.d, time: payload.t, id: payload.i } : null;
}

export const eventCursorSchema = z
  .string()
  .min(1)
  .max(MAX_EVENT_CURSOR_LENGTH)
  .refine((value) => decodeEventCursor(value) !== null, { message: 'Invalid cursor.' });

export const activityRecordSchema = eventInput.extend({
  id: z.string(),
  version: z.number(),
  user_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const calendarDaySummarySchema = z.object({
  date: isoDateSchema,
  points: z.int(),
  count: z.int().positive(),
});

export const calendarOverviewSchema = z.object({
  month: calendarMonthSchema,
  days: z.array(calendarDaySummarySchema),
  months: z.array(calendarMonthSchema),
  snapshot: z.int().positive(),
});

export const eventsPageSchema = z.object({
  events: z.array(activityRecordSchema),
  nextCursor: eventCursorSchema.nullable(),
  snapshot: z.int().positive(),
});

export function calendarMonthRange(
  month: string,
  firstDay: WeekStart = 'monday',
): { from: string; to: string } {
  const valid = calendarMonthSchema.parse(month);
  const [first, last] = monthBounds(new Date(`${valid}-01T00:00:00Z`));
  return {
    from: clippedCivilIso(startOfWeek(first, firstDay)),
    to: clippedCivilIso(addDays(startOfWeek(last, firstDay), 6)),
  };
}

export type ActivityRecord = z.infer<typeof activityRecordSchema>;
export type CalendarDaySummary = z.infer<typeof calendarDaySummarySchema>;
export type CalendarOverview = z.infer<typeof calendarOverviewSchema>;
export type EventsPage = z.infer<typeof eventsPageSchema>;
