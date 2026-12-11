import { matchAppPath, type AppPathMatch } from '../../shared/app-routes.js';
import type { Activity } from '../api/calendar.js';
import { assistantIds } from '../assistant/agents.js';
import {
  iso,
  scoreLabels,
  today,
  weekStart,
  type ConnectChannel,
  type Route,
  type Screen,
  type SiriPlatform,
  type View,
} from './model.js';

const PANEL_SCREENS = new Set<string>(['journal', 'stats', 'period', 'rubric']);
const ROUTE_QUERY_PARAMS = [
  'date',
  'month',
  'screen',
  'view',
  'event',
  'channel',
  'agent',
  'platform',
] as const;

function parseConnectChannel(value: string | null): ConnectChannel {
  if (value === 'messengers' || value === 'siri' || value === 'mcp') {
    return value;
  }
  return 'mcp';
}

function parseSiriPlatform(value: string | null): SiriPlatform {
  return value === 'mac' ? 'mac' : 'ios';
}

export function hasExplicitRoute(url: URL): boolean {
  const matched = matchAppPath(url.pathname);
  if (matched && matched.kind !== 'home') {
    return true;
  }
  return ROUTE_QUERY_PARAMS.some((param) => url.searchParams.has(param));
}

export interface ParseRouteOptions {
  now?: Date | undefined;
  missingEventIds?: ReadonlySet<string> | undefined;
}

function parseDateAnchor(value: string | null, fallback: Date): Date {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return fallback;
  }
  const candidate = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+candidate) || candidate.getUTCFullYear() <= 0 || iso(candidate) !== value) {
    return fallback;
  }
  return candidate;
}

function parseMonthAnchor(value: string | null): Date | undefined {
  if (!value || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value.startsWith('0000')) {
    return undefined;
  }
  return new Date(`${value}-01T00:00:00Z`);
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
      return {
        view: 'month',
        anchor: defaultAnchor,
        monthAnchor: queryMonth,
        screen: 'calendar',
        modal: 'settings',
      };
    case 'connections':
      return {
        view: 'month',
        anchor: defaultAnchor,
        monthAnchor: queryMonth,
        screen: 'calendar',
        modal: 'connections',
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

function parseLegacyQueryRoute(
  query: URLSearchParams,
  current: Date,
  eventsById: ReadonlyMap<string, Activity>,
  options: ParseRouteOptions,
): Route {
  const period = query.get('view');
  const view: View = period && Object.hasOwn(scoreLabels, period) ? (period as View) : 'month';
  const monthAnchor = parseMonthAnchor(query.get('month'));
  const rawDate = query.get('date');
  const anchor = rawDate
    ? parseDateAnchor(rawDate, current)
    : resolveAnchorForMonth(monthAnchor, current);
  const screen = query.get('screen');

  if (screen === 'connect') {
    const channel = parseConnectChannel(query.get('channel'));
    if (channel === 'messengers') {
      return { view, anchor, monthAnchor, screen, channel };
    }
    if (channel === 'siri') {
      return {
        view,
        anchor,
        monthAnchor,
        screen,
        channel,
        platform: parseSiriPlatform(query.get('platform')),
      };
    }
    const agent = query.get('agent') || '';
    return {
      view,
      anchor,
      monthAnchor,
      screen,
      channel,
      assistant: assistantIds.includes(agent) ? agent : 'chatgpt',
    };
  }

  if (screen === 'event') {
    return parseEventRoute(
      query.get('event') || '',
      view,
      anchor,
      monthAnchor,
      eventsById,
      options,
    );
  }

  return {
    view,
    anchor,
    monthAnchor,
    screen: screen && PANEL_SCREENS.has(screen) ? (screen as Screen) : 'calendar',
  };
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
  return parseLegacyQueryRoute(url.searchParams, current, eventsById, options);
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
    return withMonthQuery('/rubric', visibleMonth, currentMonth);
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

  if (screen === 'stats' || view === 'day') {
    const params = new URLSearchParams();
    if (view !== 'month') {
      params.set('view', view);
    }
    params.set('date', anchorIso);
    if (monthAnchor && visibleMonth !== anchorMonth) {
      params.set('month', visibleMonth);
    }
    if (screen !== 'calendar') {
      params.set('screen', screen);
    }
    return `/?${params.toString()}`;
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
    return withMonthQuery('/settings', visibleMonth, currentMonth);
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
