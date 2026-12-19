import type { WeekStart } from '../../shared/calendar-format.js';
import type { getCalendarOverview, getEventsPage, getEventById } from '../api/calendar.js';
import {
  eventWindowForRoute,
  visibleMonthForRoute,
  type EventWindow,
  type Route,
} from '../calendar/model.js';
export interface CalendarApiDeps {
  getCalendarOverview: typeof getCalendarOverview;
  getEventsPage: typeof getEventsPage;
  getEventById: typeof getEventById;
}

// Boot assembles one snapshot. Navigation can cancel each request independently.
export class CalendarLoader {
  constructor(private readonly api: CalendarApiDeps) {}

  targets(route: Route, weekStart?: WeekStart) {
    return {
      month: visibleMonthForRoute(route),
      eventWindow: eventWindowForRoute(route, weekStart ?? 'monday'),
      detailId: route.screen === 'event' ? (route.eventId ?? null) : null,
    };
  }

  event(expectedAccount: string, signal: AbortSignal, id: string) {
    return this.api.getEventById({ id, expectedAccount, signal });
  }

  overview(
    expectedAccount: string,
    signal: AbortSignal,
    month: string,
    weekStart?: WeekStart,
    etag?: string | null,
  ) {
    return this.api.getCalendarOverview({ expectedAccount, signal, month, weekStart, etag });
  }

  page(
    expectedAccount: string,
    signal: AbortSignal,
    range: Pick<EventWindow, 'from' | 'to'>,
    options: { etag?: string | null; cursor?: string; snapshot?: number } = {},
  ) {
    return this.api.getEventsPage({
      from: range.from,
      to: range.to,
      expectedAccount,
      signal,
      ...options,
    });
  }
}
