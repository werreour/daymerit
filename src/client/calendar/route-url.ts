import { isCivilMonth, parseCivilDate } from '../../shared/civil-date.js';
import {
  dayReviewPath,
  RUBRIC_PATH,
  SETTINGS_PATH,
  matchAppPath,
  type AppPathMatch,
} from '../../shared/app-routes.js';
import type { Activity } from '../api/calendar.js';
import { assistantIds } from '../assistant/agents.js';
import { iso, today, weekStart, type Route, type View } from './model.js';

export function hasExplicitRoute(url: URL): boolean {
  const matched = matchAppPath(url.pathname);
  if (matched && matched.kind !== 'home') {
    return true;
  }
  return parseMonthAnchor(url.searchParams.get('month')) !== undefined;
}

export interface ParseRouteOptions {
  now?: Date | undefined;
  missingEventIds?: ReadonlySet<string> | undefined;
}

function parseDateAnchor(value: string, fallback: Date): Date {
  return parseCivilDate(value) ?? fallback;
}

function parseMonthAnchor(value: string | null): Date | undefined {
  return value && isCivilMonth(value) ? new Date(`${value}-01T00:00:00Z`) : undefined;
}

function resolveAnchorForMonth(monthAnchor: Date | undefined, current: Date): Date {
  return monthAnchor && iso(monthAnchor).slice(0, 7) !== iso(current).slice(0, 7)
    ? monthAnchor
    : current;
}

function parseEventRoute(
  id: string,
  view: View,
  anchor: Date,
  monthAnchor: Date | undefined,
  eventsById: ReadonlyMap<string, Activity>,
  options: ParseRouteOptions,
): Route {
  const event = eventsById.get(id);
  if (event) {
    return {
      view,
      anchor: new Date(`${event.date}T00:00:00Z`),
      monthAnchor,
      screen: 'event',
      event,
      eventId: event.id,
    };
  }
  if (id && !options.missingEventIds?.has(id)) {
    return { view, anchor, monthAnchor, screen: 'event', eventId: id };
  }
  return { view, anchor, monthAnchor, screen: 'calendar' };
}

function parsePathRoute(
  match: Exclude<AppPathMatch, { kind: 'home' }>,
  query: URLSearchParams,
  current: Date,
  eventsById: ReadonlyMap<string, Activity>,
  options: ParseRouteOptions,
): Route {
  const queryMonth = parseMonthAnchor(query.get('month'));
  const defaultAnchor = resolveAnchorForMonth(queryMonth, current);

  switch (match.kind) {
    case 'month': {
      const monthDate = parseMonthAnchor(match.month)!;
      return {
        view: 'month',
        anchor: resolveAnchorForMonth(monthDate, current),
        screen: 'calendar',
      };
    }
    case 'month-review': {
      const monthDate = parseMonthAnchor(match.month)!;
      return { view: 'month', anchor: monthDate, screen: 'period' };
    }
    case 'day-view':
      return {
        view: 'day',
        anchor: parseDateAnchor(match.date, current),
        monthAnchor: queryMonth,
        screen: match.screen,
      };
    case 'stats':
      return {
        view: match.view,
        anchor: parseDateAnchor(match.date, current),
        monthAnchor: queryMonth,
        screen: 'stats',
      };
    case 'day': {
      const anchor = parseDateAnchor(match.date, current);
      return { view: 'month', anchor, monthAnchor: queryMonth, screen: 'journal' };
    }
    case 'week': {
      const anchor = parseDateAnchor(match.date, current);
      return { view: 'week', anchor, monthAnchor: queryMonth, screen: 'period' };
    }
    case 'week-day': {
      const anchor = parseDateAnchor(match.date, current);
      return { view: 'week', anchor, monthAnchor: queryMonth, screen: 'journal' };
    }
    case 'event': {
      const view: View = match.scope === 'week' ? 'week' : 'month';
      const anchor =
        match.scope === 'month' && match.anchor
          ? (parseMonthAnchor(match.anchor) ?? defaultAnchor)
          : match.anchor
            ? parseDateAnchor(match.anchor, defaultAnchor)
            : defaultAnchor;
      return parseEventRoute(match.eventId, view, anchor, queryMonth, eventsById, options);
    }
    case 'rubric':
      return { view: 'month', anchor: defaultAnchor, monthAnchor: queryMonth, screen: 'rubric' };
    case 'settings':
    case 'connections':
      return {
        view: 'month',
        anchor: defaultAnchor,
        monthAnchor: queryMonth,
        screen: 'calendar',
        modal: match.kind,
      };
    case 'connect': {
      const base = {
        view: 'month' as const,
        anchor: defaultAnchor,
        monthAnchor: queryMonth,
        screen: 'connect' as const,
      };
      if (match.channel === 'messengers') {
        return { ...base, channel: 'messengers' };
      }
      if (match.channel === 'siri') {
        return { ...base, channel: 'siri', platform: match.platform };
      }
      return {
        ...base,
        channel: 'mcp',
        assistant: assistantIds.includes(match.assistant) ? match.assistant : 'chatgpt',
      };
    }
  }
}

export function parseRoute(
  url: URL,
  eventsById: ReadonlyMap<string, Activity>,
  options: ParseRouteOptions = {},
): Route {
  const current = options.now ?? today();
  const matched = matchAppPath(url.pathname);
  if (matched && matched.kind !== 'home') {
    return parsePathRoute(matched, url.searchParams, current, eventsById, options);
  }
  const monthAnchor = parseMonthAnchor(url.searchParams.get('month'));
  return {
    view: 'month',
    anchor: resolveAnchorForMonth(monthAnchor, current),
    monthAnchor,
    screen: 'calendar',
  };
}

function withMonthQuery(pathname: string, month: string | undefined, defaultMonth: string): string {
  if (!month || month === defaultMonth) {
    return pathname;
  }
  return `${pathname}?month=${month}`;
}

export function formatRouteHref(route: Route): string {
  const { view, anchor, monthAnchor, screen, modal, event, eventId, channel, assistant, platform } =
    route;
  const anchorIso = iso(anchor);
  const anchorMonth = anchorIso.slice(0, 7);
  const currentMonth = iso(today()).slice(0, 7);
  const visibleMonth = monthAnchor ? iso(monthAnchor).slice(0, 7) : anchorMonth;

  if (screen === 'connect') {
    let path: string;
    if (channel === 'messengers') {
      path = '/connections/messengers';
    } else if (channel === 'siri') {
      path = `/connections/siri/${platform || 'ios'}`;
    } else {
      path = `/connections/mcp/${assistant || 'chatgpt'}`;
    }
    return withMonthQuery(path, visibleMonth, currentMonth);
  }

  if (screen === 'rubric') {
    return withMonthQuery(RUBRIC_PATH, visibleMonth, currentMonth);
  }

  if (screen === 'event') {
    const id = event?.id || eventId || '';
    const encoded = encodeURIComponent(id);
    if (!id) {
      return withMonthQuery('/', visibleMonth, currentMonth);
    }
    if (view === 'week') {
      const weekIso = iso(weekStart(anchor));
      return withMonthQuery(`/week/${weekIso}/event/${encoded}`, visibleMonth, weekIso.slice(0, 7));
    }
    const dayIso = event ? event.date : anchorIso;
    return withMonthQuery(`/day/${dayIso}/event/${encoded}`, visibleMonth, dayIso.slice(0, 7));
  }

  if (screen === 'stats') {
    return withMonthQuery(`/stats/${view}/${anchorIso}`, visibleMonth, anchorMonth);
  }

  if (view === 'day' && !modal) {
    const path = screen === 'period' ? dayReviewPath(anchorIso) : `/day/${anchorIso}/${screen}`;
    return withMonthQuery(path, visibleMonth, anchorMonth);
  }

  if (screen === 'journal') {
    if (view === 'week') {
      const weekIso = iso(weekStart(anchor));
      return withMonthQuery(`/week/${weekIso}/day/${anchorIso}`, visibleMonth, anchorMonth);
    }
    return withMonthQuery(`/day/${anchorIso}`, visibleMonth, anchorMonth);
  }

  if (screen === 'period') {
    if (view === 'week') {
      const weekIso = iso(weekStart(anchor));
      return withMonthQuery(`/week/${weekIso}`, visibleMonth, weekIso.slice(0, 7));
    }
    return `/month/${anchorMonth}/review`;
  }

  if (modal === 'settings') {
    return withMonthQuery(SETTINGS_PATH, visibleMonth, currentMonth);
  }

  if (modal === 'connections') {
    return withMonthQuery('/connections', visibleMonth, currentMonth);
  }

  if (view === 'week') {
    const weekIso = iso(weekStart(anchor));
    return withMonthQuery(`/week/${weekIso}`, visibleMonth, weekIso.slice(0, 7));
  }

  return visibleMonth === currentMonth ? '/' : `/month/${visibleMonth}`;
}
