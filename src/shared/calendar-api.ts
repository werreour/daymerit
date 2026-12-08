import { z } from 'zod';
import { encodeCursor, decodeCursor, MAX_CURSOR_LENGTH } from './cursor.js';
import { eventFields, eventInput } from './schemas.js';

export const CALENDAR_PAGE_DEFAULT_LIMIT = 50;
export const CALENDAR_PAGE_MAX_LIMIT = 100;
export const MAX_EVENT_CURSOR_LENGTH = MAX_CURSOR_LENGTH;

const ONE_DAY_MS = 86_400_000;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isoDateSchema = eventFields.date;
export const calendarMonthSchema = z
  .string()
  .regex(MONTH_PATTERN, 'Invalid month.')
  .refine((value) => !value.startsWith('0000'), 'Invalid month.');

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

function utcDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
}

function formatUtcIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  if (year < 1) {
    return '0001-01-01';
  }
  if (year > 9999) {
    return '9999-12-31';
  }
  const y = String(year).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function calendarMonthRange(month: string): { from: string; to: string } {
  const valid = calendarMonthSchema.parse(month);
  const year = Number(valid.slice(0, 4));
  const monthIndex = Number(valid.slice(5, 7)) - 1;
  const firstOfMonth = utcDate(year, monthIndex, 1);
  const lastOfMonth = utcDate(year, monthIndex + 1, 0);
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const endOffset = 6 - ((lastOfMonth.getUTCDay() + 6) % 7);
  return {
    from: formatUtcIsoDate(new Date(firstOfMonth.getTime() - startOffset * ONE_DAY_MS)),
    to: formatUtcIsoDate(new Date(lastOfMonth.getTime() + endOffset * ONE_DAY_MS)),
  };
}

export type ActivityRecord = z.infer<typeof activityRecordSchema>;
export type CalendarDaySummary = z.infer<typeof calendarDaySummarySchema>;
export type CalendarOverview = z.infer<typeof calendarOverviewSchema>;
export type EventsPage = z.infer<typeof eventsPageSchema>;
