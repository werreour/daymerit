import { isCivilMonth, parseCivilDate } from '../../shared/civil-date.js';
import {
  assistantPath,
  dayReviewPath,
  RUBRIC_PATH,
  SETTINGS_PATH,
  matchAppPath,
  type AppPathMatch,
} from '../../shared/app-routes.js';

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

function parsePathRoute(
  match: Exclude<AppPathMatch, { kind: 'home' }>,
  query: URLSearchParams,
  current: Date,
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
      return { view, anchor, monthAnchor: queryMonth, screen: 'event', eventId: match.eventId };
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
        assistant: match.assistant,
      };
    }
  }
}

export function parseRoute(url: URL, options: ParseRouteOptions = {}): Route {
  const current = options.now ?? today();
  const matched = matchAppPath(url.pathname);
  if (matched && matched.kind !== 'home') {
    return parsePathRoute(matched, url.searchParams, current);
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

function connectionPath({ channel, platform, assistant }: Route) {
  if (channel === 'messengers') {
    return '/connections/messengers';
  }
  if (channel === 'siri') {
    return `/connections/siri/${platform || 'ios'}`;
  }
  return assistantPath(assistant || 'chatgpt');
}

function eventHref({ eventId, view, anchor }: Route, visibleMonth: string, currentMonth: string) {
  if (!eventId) {
    return withMonthQuery('/', visibleMonth, currentMonth);
  }
  const week = view === 'week';
  const date = iso(week ? weekStart(anchor) : anchor);
  const path = `/${week ? 'week' : 'day'}/${date}/event/${encodeURIComponent(eventId)}`;
  return withMonthQuery(path, visibleMonth, date.slice(0, 7));
}

export function formatRouteHref(route: Route): string {
  const { view, anchor, monthAnchor, screen, modal } = route;
  const anchorIso = iso(anchor);
  const anchorMonth = anchorIso.slice(0, 7);
  const currentMonth = iso(today()).slice(0, 7);
  const visibleMonth = monthAnchor ? iso(monthAnchor).slice(0, 7) : anchorMonth;

  if (screen === 'connect') {
    return withMonthQuery(connectionPath(route), visibleMonth, currentMonth);
  }
  if (screen === 'rubric') {
    return withMonthQuery(RUBRIC_PATH, visibleMonth, currentMonth);
  }

  if (screen === 'event') {
    return eventHref(route, visibleMonth, currentMonth);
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
