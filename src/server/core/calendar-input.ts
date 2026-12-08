import { z } from 'zod';
import {
  CALENDAR_PAGE_DEFAULT_LIMIT,
  CALENDAR_PAGE_MAX_LIMIT,
  calendarMonthSchema,
  eventCursorSchema,
  isoDateSchema,
} from '../../shared/calendar-api.js';
import { eventFields, guide } from '../../shared/schemas.js';
import { assertEnglishText, eventInput, parse, type EventInput } from '../../shared/schemas.js';
import { fail } from '../../shared/errors.js';

export const activityFields = [
  'date',
  'time',
  'title',
  'points',
  'context',
  'description',
] as const;

export function validateActivity(value: unknown): EventInput {
  const activity = parse(eventInput, value);
  assertEnglishText(
    `${activity.title} ${activity.context} ${activity.description}`,
    'Translate the title, context and description into English before saving.',
  );
  return activity;
}

export function activityId(value: unknown): string {
  const parsed = activityIdSchema.safeParse(value);
  if (!parsed.success) {
    fail('Invalid ID.');
  }
  return parsed.data;
}

export function calendarMonth(value: unknown): string {
  const parsed = calendarMonthSchema.safeParse(value);
  if (!parsed.success) {
    fail('Invalid month.');
  }
  return parsed.data;
}

export const activityIdSchema = z.string().regex(/^[a-zA-Z0-9:_-]{1,100}$/);
export const activityCreateSchema = z.strictObject({
  id: activityIdSchema.optional(),
  ...eventFields,
  context: eventFields.context.default(''),
  description: eventFields.description.default(''),
});
export const activityChangesSchema = z.strictObject(eventFields).partial();
export const activityUpdateSchema = activityChangesSchema.extend({ version: z.int().positive() });
export const guideUpdateSchema = z.strictObject({ version: z.int().positive(), document: guide });

export const activityListSchema = z
  .strictObject({
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    cursor: eventCursorSchema.optional(),
    snapshot: z.int().positive().optional(),
    limit: z.int().min(1).max(CALENDAR_PAGE_MAX_LIMIT).default(CALENDAR_PAGE_DEFAULT_LIMIT),
  })
  .superRefine((value, ctx) => {
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({ code: 'custom', message: 'Invalid date range.' });
    }
    if (value.cursor && value.snapshot === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Snapshot is required when using a cursor.' });
    }
  });

export const activityEditSchema = z.strictObject({
  id: activityIdSchema,
  version: z.int().positive(),
  changes: activityChangesSchema,
});
export const activityVersionSchema = activityEditSchema.omit({ changes: true });
export type ActivityCreate = z.output<typeof activityCreateSchema>;
export type ActivityEdit = z.output<typeof activityEditSchema>;
export type ActivityVersion = z.output<typeof activityVersionSchema>;
export type ActivityListQuery = z.output<typeof activityListSchema>;
export type GuideUpdate = z.output<typeof guideUpdateSchema>;
