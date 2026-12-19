import type { WeekStart } from '../../shared/calendar-format.js';
import type { CalendarLoader } from './calendar-loader.js';
import type { Activity } from '../api/calendar.js';
import { todayInTimeZone, type Route } from '../calendar/model.js';
import { hasExplicitRoute, parseRoute } from '../calendar/route-url.js';
import type { SessionCalendarCommit } from './calendar-store.js';

export class CalendarChanged extends Error {}

async function resolveOverview(
  loader: CalendarLoader,
  load: CalendarLoad,
  month: string,
  tag: string | null,
) {
  const { profileId, signal, weekStart, url, isInitialBoot } = load;
  const first = await loader.overview(profileId, signal, month, weekStart, tag);
  const last =
    first.changed && isInitialBoot && !hasExplicitRoute(url) && !first.data.months.includes(month)
      ? first.data.months.at(-1)
      : undefined;
  if (!last) {
    return { overviewMonth: month, overviewResult: first, redirectMonth: null };
  }
  const latest = await loader.overview(profileId, signal, last, weekStart);
  return { overviewMonth: last, overviewResult: latest, redirectMonth: last };
}

export function resolveEventRoute(
  route: Route,
  event: Activity | undefined,
  missing: boolean,
): Route {
  if (route.screen !== 'event') {
    return route;
  }
  if (event) {
    return { ...route, anchor: new Date(`${event.date}T00:00:00Z`) };
  }
  if (missing) {
    const { eventId: _id, ...base } = route;
    return { ...base, screen: 'calendar' };
  }
  return route;
}

export interface CalendarLoad {
  weekStart?: WeekStart | undefined;
  url: URL;
  profileId: string;
  timeZone: string;
  nowMs: number;
  isInitialBoot: boolean;
  signal: AbortSignal;
}

interface CalendarCache {
  overviewTag: string | null;
  overviewMonth: string | null;
  overviewSnapshot: number | null;
  eventsTag: string | null;
  eventsWindowKey: string | null;
  eventsById: ReadonlyMap<string, Activity>;
}

export async function prepareCalendar(
  load: CalendarLoad,
  loader: CalendarLoader,
  cache: CalendarCache,
  sameAccount: boolean,
): Promise<SessionCalendarCommit> {
  const { url, profileId, timeZone, nowMs, signal, weekStart } = load;
  const route = parseRoute(url, { now: todayInTimeZone(timeZone, new Date(nowMs)) });
  const { detailId } = loader.targets(route, weekStart);
  const cached = sameAccount && detailId ? cache.eventsById.get(detailId) : undefined;
  const reuse = cached?.user_id === profileId;
  let resolvedEvent = detailId
    ? reuse
      ? cached
      : await loader.event(profileId, signal, detailId)
    : null;
  const targets = () =>
    loader.targets(
      resolveEventRoute(route, resolvedEvent ?? undefined, Boolean(detailId && !resolvedEvent)),
      weekStart,
    );
  let target = targets();
  const tag = sameAccount && cache.overviewMonth === target.month ? cache.overviewTag : null;
  let overview = await resolveOverview(loader, load, target.month, tag);
  if (reuse && detailId && overview.overviewResult.changed) {
    resolvedEvent = await loader.event(profileId, signal, detailId);
    target = targets();
    if (target.month !== overview.overviewMonth) {
      overview = await resolveOverview(loader, load, target.month, null);
    }
  }
  const eventWindow = overview.redirectMonth ? null : target.eventWindow;
  const { overviewResult } = overview;
  const etag =
    sameAccount && cache.eventsWindowKey === eventWindow?.key && !overviewResult.changed
      ? cache.eventsTag
      : null;
  const eventWindowResult = eventWindow
    ? await loader.page(profileId, signal, eventWindow, { etag })
    : null;
  const snapshot = overviewResult.changed ? overviewResult.data.snapshot : cache.overviewSnapshot;
  if (
    eventWindowResult?.changed &&
    snapshot !== null &&
    eventWindowResult.data.snapshot !== snapshot
  ) {
    throw new CalendarChanged();
  }
  return {
    accountId: profileId,
    switchedAccount: !sameAccount,
    ...overview,
    resolvedEvent,
    missingEventId: resolvedEvent ? null : detailId,
    eventWindow,
    eventWindowResult,
  };
}
