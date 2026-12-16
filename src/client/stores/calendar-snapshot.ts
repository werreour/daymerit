import type { WeekStart } from '../../shared/calendar-format.js';
import { matchAppPath } from '../../shared/app-routes.js';
import type { Activity, ActivityPage, CalendarOverview } from '../api/calendar.js';
import type { ConditionalResult } from '../api/transport.js';
import {
  eventWindowForRoute,
  todayInTimeZone,
  visibleMonthForRoute,
  type EventWindow,
} from '../calendar/model.js';
import { hasExplicitRoute, parseRoute } from '../calendar/route-url.js';
import type { CalendarApiDeps, SessionCalendarCommit } from './calendar-store.js';

export class CalendarChanged extends Error {}

interface DeepLinkResolution {
  resolvedEvent: Activity | null;
  missingEventId: string | null;
  fromCache: boolean;
}

async function resolveDeepLinkEvent(
  url: URL,
  profileId: string,
  sameAccount: boolean,
  cachedEventsById: ReadonlyMap<string, Activity>,
  api: CalendarApiDeps,
  signal: AbortSignal,
): Promise<DeepLinkResolution> {
  const match = matchAppPath(url.pathname);
  if (match?.kind !== 'event') {
    return { resolvedEvent: null, missingEventId: null, fromCache: false };
  }
  const id = match.eventId;
  if (sameAccount) {
    const cached = cachedEventsById.get(id);
    if (cached && cached.user_id === profileId) {
      return { resolvedEvent: cached, missingEventId: null, fromCache: true };
    }
  }
  const fetched = await api.getEventById({ id, expectedAccount: profileId, signal });
  return fetched
    ? { resolvedEvent: fetched, missingEventId: null, fromCache: false }
    : { resolvedEvent: null, missingEventId: id, fromCache: false };
}

async function reconcileDeepLinkEvent(
  initial: DeepLinkResolution,
  overviewChanged: boolean,
  profileId: string,
  api: CalendarApiDeps,
  signal: AbortSignal,
): Promise<{ resolvedEvent: Activity | null; missingEventId: string | null }> {
  if (!initial.fromCache || !initial.resolvedEvent || !overviewChanged) {
    return { resolvedEvent: initial.resolvedEvent, missingEventId: initial.missingEventId };
  }
  const refreshed = await api.getEventById({
    id: initial.resolvedEvent.id,
    expectedAccount: profileId,
    signal,
  });
  return refreshed
    ? { resolvedEvent: refreshed, missingEventId: null }
    : { resolvedEvent: null, missingEventId: initial.resolvedEvent.id };
}

async function resolveOverviewForUrl(params: {
  weekStart?: WeekStart | undefined;
  url: URL;
  targetMonth: string;
  profileId: string;
  overviewTag: string | null;
  isInitialBoot: boolean;
  api: CalendarApiDeps;
  signal: AbortSignal;
}) {
  const first = await params.api.getCalendarOverview({
    weekStart: params.weekStart,
    month: params.targetMonth,
    expectedAccount: params.profileId,
    etag: params.overviewTag,
    signal: params.signal,
  });
  if (!params.isInitialBoot || hasExplicitRoute(params.url) || !first.changed) {
    return { overviewMonth: params.targetMonth, overviewResult: first, redirectMonth: null };
  }
  const lastMonth = first.data.months.at(-1);
  if (!lastMonth || first.data.months.includes(params.targetMonth)) {
    return { overviewMonth: params.targetMonth, overviewResult: first, redirectMonth: null };
  }
  const latest = await params.api.getCalendarOverview({
    weekStart: params.weekStart,
    month: lastMonth,
    expectedAccount: params.profileId,
    signal: params.signal,
  });
  return { overviewMonth: lastMonth, overviewResult: latest, redirectMonth: lastMonth };
}

async function loadInitialWindowEvents(params: {
  eventWindow: EventWindow | null;
  sameAccount: boolean;
  eventsWindowKey: string | null;
  eventsTag: string | null;
  overviewResult: ConditionalResult<CalendarOverview>;
  overviewSnapshot: number | null;
  profileId: string;
  api: CalendarApiDeps;
  signal: AbortSignal;
}): Promise<ConditionalResult<ActivityPage> | null> {
  if (!params.eventWindow) {
    return null;
  }
  const canUseEventsTag =
    params.sameAccount &&
    params.eventsWindowKey === params.eventWindow.key &&
    !params.overviewResult.changed
      ? params.eventsTag
      : null;
  const pageResult = await params.api.getEventsPage({
    from: params.eventWindow.from,
    to: params.eventWindow.to,
    expectedAccount: params.profileId,
    etag: canUseEventsTag,
    signal: params.signal,
  });
  const overviewSnap = params.overviewResult.changed
    ? params.overviewResult.data.snapshot
    : params.overviewSnapshot;
  if (pageResult.changed && overviewSnap !== null && pageResult.data.snapshot !== overviewSnap) {
    throw new CalendarChanged();
  }
  return pageResult;
}

function parseInitialRoute(
  url: URL,
  deepLink: Pick<DeepLinkResolution, 'resolvedEvent' | 'missingEventId'>,
  timeZone: string,
  nowMs: number,
) {
  const lookup = deepLink.resolvedEvent
    ? new Map([[deepLink.resolvedEvent.id, deepLink.resolvedEvent]])
    : new Map();
  const missing = deepLink.missingEventId ? new Set([deepLink.missingEventId]) : undefined;
  return parseRoute(url, lookup, {
    now: todayInTimeZone(timeZone, new Date(nowMs)),
    missingEventIds: missing,
  });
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
  api: CalendarApiDeps,
  cache: CalendarCache,
  sameAccount: boolean,
): Promise<SessionCalendarCommit> {
  const { url, profileId, timeZone, nowMs, isInitialBoot, signal } = load;
  const initial = await resolveDeepLinkEvent(
    url,
    profileId,
    sameAccount,
    cache.eventsById,
    api,
    signal,
  );
  let route = parseInitialRoute(url, initial, timeZone, nowMs);
  const targetMonth = visibleMonthForRoute(route);
  const overviewTag = sameAccount && cache.overviewMonth === targetMonth ? cache.overviewTag : null;
  let overview = await resolveOverviewForUrl({
    weekStart: load.weekStart,
    url,
    targetMonth,
    profileId,
    overviewTag,
    isInitialBoot,
    api,
    signal,
  });
  const detail = await reconcileDeepLinkEvent(
    initial,
    overview.overviewResult.changed,
    profileId,
    api,
    signal,
  );
  if (initial.fromCache && overview.overviewResult.changed) {
    route = parseInitialRoute(url, detail, timeZone, nowMs);
    const actualMonth = visibleMonthForRoute(route);
    if (actualMonth !== targetMonth) {
      overview = await resolveOverviewForUrl({
        weekStart: load.weekStart,
        url,
        targetMonth: actualMonth,
        profileId,
        overviewTag: null,
        isInitialBoot,
        api,
        signal,
      });
    }
  }
  const eventWindow = overview.redirectMonth
    ? null
    : eventWindowForRoute(route, load.weekStart ?? 'monday');
  const eventWindowResult = await loadInitialWindowEvents({
    eventWindow,
    sameAccount,
    eventsWindowKey: cache.eventsWindowKey,
    eventsTag: cache.eventsTag,
    overviewResult: overview.overviewResult,
    overviewSnapshot: cache.overviewSnapshot,
    profileId,
    api,
    signal,
  });
  return {
    accountId: profileId,
    switchedAccount: !sameAccount,
    ...overview,
    ...detail,
    eventWindow,
    eventWindowResult,
  };
}
