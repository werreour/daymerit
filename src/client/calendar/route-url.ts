import type { Activity } from '../api/calendar.js';
import { assistantIds } from '../assistant/agents.js';
import {
  iso,
  scoreLabels,
  today,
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
  const candidate = new Date(value);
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

export function parseRoute(
  url: URL,
  eventsById: ReadonlyMap<string, Activity>,
  options: ParseRouteOptions = {},
): Route {
  const query = url.searchParams;
  const period = query.get('view');
  const view: View = period && Object.hasOwn(scoreLabels, period) ? (period as View) : 'month';
  const monthAnchor = parseMonthAnchor(query.get('month'));
  const rawDate = query.get('date');
  const current = options.now ?? today();
  const anchor = rawDate
    ? parseDateAnchor(rawDate, current)
    : monthAnchor && iso(monthAnchor).slice(0, 7) !== iso(current).slice(0, 7)
      ? monthAnchor
      : current;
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
    const id = query.get('event') || '';
    const event = eventsById.get(id);
    if (event) {
      return { view, anchor: new Date(event.date), monthAnchor, screen, event, eventId: event.id };
    }
    if (id && !options.missingEventIds?.has(id)) {
      return { view, anchor, monthAnchor, screen, eventId: id };
    }
  }

  return {
    view,
    anchor,
    monthAnchor,
    screen: screen && PANEL_SCREENS.has(screen) ? (screen as Screen) : 'calendar',
  };
}

export function formatRouteHref({
  view,
  anchor,
  monthAnchor,
  screen,
  event,
  eventId,
  channel,
  assistant,
  platform,
}: Route): string {
  const query = new URLSearchParams();
  if (view !== 'month') {
    query.set('view', view);
  }
  if (+anchor !== +today() || view !== 'month' || screen !== 'calendar') {
    query.set('date', iso(anchor));
  }
  if (screen !== 'calendar') {
    query.set('screen', screen);
  }
  if (monthAnchor) {
    query.set('month', iso(monthAnchor).slice(0, 7));
  }
  if (screen === 'connect') {
    if (channel === 'messengers') {
      query.set('channel', 'messengers');
    } else if (channel === 'siri') {
      query.set('channel', 'siri');
      query.set('platform', platform || 'ios');
    } else {
      query.set('agent', assistant || 'chatgpt');
    }
  }
  if (screen === 'event') {
    query.set('event', event?.id || eventId || '');
  }
  const pathname = typeof location !== 'undefined' ? location.pathname : '/';
  return pathname + (query.size ? `?${query.toString()}` : '');
}
