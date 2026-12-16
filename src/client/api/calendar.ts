import type { WeekStart } from '../../shared/calendar-format.js';
import { z } from 'zod';
import {
  CALENDAR_PAGE_DEFAULT_LIMIT,
  activityRecordSchema,
  calendarOverviewSchema,
  eventsPageSchema,
  type ActivityRecord,
  type CalendarDaySummary,
  type CalendarOverview,
  type EventsPage,
} from '../../shared/calendar-api.js';
import {
  ApiError,
  isNotFoundError,
  requestConditionalJson,
  requestJson,
  type ConditionalResult,
} from './transport.js';

export const FULL_HISTORY_FROM = '0001-01-01';
export const FULL_HISTORY_TO = '9999-12-31';

export type Activity = ActivityRecord;
export type ActivityPage = EventsPage;
export type { CalendarDaySummary, CalendarOverview };

const activityDetailSchema = z.object({
  event: activityRecordSchema,
});

export interface EventsQuery {
  from?: string | undefined;
  to?: string | undefined;
  cursor?: string | undefined;
  snapshot?: number | undefined;
  limit?: number | undefined;
}

export function calendarOverviewPath(month: string, weekStart: WeekStart = 'monday'): string {
  return `/api/calendar?month=${encodeURIComponent(month)}&weekStart=${weekStart}`;
}

export function eventsPagePath({ from, to, cursor, snapshot, limit }: EventsQuery = {}): string {
  const query = new URLSearchParams();
  if (from !== undefined) {
    query.set('from', from);
  }
  if (to !== undefined) {
    query.set('to', to);
  }
  if (cursor !== undefined) {
    query.set('cursor', cursor);
  }
  if (snapshot !== undefined) {
    query.set('snapshot', String(snapshot));
  }
  if (limit !== undefined) {
    query.set('limit', String(limit));
  }
  const encoded = query.toString();
  return encoded ? `/api/events?${encoded}` : '/api/events';
}

export function getCalendarOverview(params: {
  month: string;
  weekStart?: WeekStart | undefined;
  expectedAccount: string;
  etag?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<ConditionalResult<CalendarOverview>> {
  return requestConditionalJson(calendarOverviewPath(params.month, params.weekStart), {
    schema: calendarOverviewSchema,
    expectedAccount: params.expectedAccount,
    etag: params.etag,
    fallbackError: 'Could not load activities.',
    signal: params.signal,
  });
}

export async function getEventsPage(params: {
  from?: string | undefined;
  to?: string | undefined;
  cursor?: string | undefined;
  snapshot?: number | undefined;
  limit?: number | undefined;
  expectedAccount: string;
  etag?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<ConditionalResult<ActivityPage>> {
  const result = await requestConditionalJson(
    eventsPagePath({
      from: params.from,
      to: params.to,
      cursor: params.cursor,
      snapshot: params.snapshot,
      limit: params.limit ?? CALENDAR_PAGE_DEFAULT_LIMIT,
    }),
    {
      schema: eventsPageSchema,
      expectedAccount: params.expectedAccount,
      etag: params.cursor ? undefined : params.etag,
      fallbackError: 'Could not load activities.',
      signal: params.signal,
    },
  );
  if (
    result.changed &&
    result.data.events.some((event) => event.user_id !== params.expectedAccount)
  ) {
    throw new ApiError('Calendar changed. Refresh and try again.', 409);
  }
  return result;
}

export async function getEventById(params: {
  id: string;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Activity | null> {
  try {
    const { event } = await requestJson(`/api/events/${encodeURIComponent(params.id)}`, {
      schema: activityDetailSchema,
      expectedAccount: params.expectedAccount,
      fallbackError: 'Could not load activities.',
      signal: params.signal,
    });
    if (event.user_id !== params.expectedAccount) {
      throw new ApiError('Calendar changed. Refresh and try again.', 409);
    }
    return event;
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}
