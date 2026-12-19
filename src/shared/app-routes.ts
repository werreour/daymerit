import { isCivilMonth, parseCivilDate } from './civil-date.js';

export const APP_ASSISTANTS = ['chatgpt', 'grok', 'claude', 'agents', 'other'] as const;

export type AssistantId = (typeof APP_ASSISTANTS)[number];
export function assistantPath(assistant?: string): string {
  if (assistant === undefined) {
    return '/connections/mcp';
  }
  return `/connections/mcp/${APP_ASSISTANTS.find((key) => key === assistant) ?? 'chatgpt'}`;
}

const MAX_EVENT_ID_LENGTH = 100;
const MAX_ENCODED_EVENT_SEGMENT = MAX_EVENT_ID_LENGTH * 12;

function decodeEventSegment(raw: string | undefined): string | null {
  if (
    !raw ||
    raw.length > MAX_ENCODED_EVENT_SEGMENT ||
    raw === '.' ||
    raw === '..' ||
    raw.includes('\\')
  ) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(raw);
    if (
      !decoded ||
      decoded.length > MAX_EVENT_ID_LENGTH ||
      decoded === '.' ||
      decoded === '..' ||
      /[\r\n\0/]/.test(decoded)
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export const RUBRIC_PATH = '/rubric';
export const SETTINGS_PATH = '/settings';
export function dayReviewPath(date: string): string {
  return `/day/${date}/review`;
}

export type AppPathMatch =
  | { kind: 'home' }
  | { kind: 'month'; month: string }
  | { kind: 'month-review'; month: string }
  | { kind: 'day'; date: string }
  | { kind: 'day-view'; date: string; screen: 'period' | 'calendar' | 'journal' }
  | { kind: 'stats'; date: string; view: 'month' | 'week' | 'day' }
  | { kind: 'week'; date: string }
  | { kind: 'week-day'; week: string; date: string }
  | { kind: 'event'; eventId: string; scope?: 'day' | 'week' | 'month'; anchor?: string }
  | { kind: 'rubric' }
  | { kind: 'settings' }
  | { kind: 'connections' }
  | { kind: 'connect'; channel: 'messengers' }
  | { kind: 'connect'; channel: 'siri'; platform: 'ios' | 'mac' }
  | { kind: 'connect'; channel: 'mcp'; assistant: AssistantId };

function matchMonthPath(parts: readonly string[]): AppPathMatch | null {
  const month = parts[1];
  if (!month || !isCivilMonth(month)) {
    return null;
  }
  if (parts.length === 2) {
    return { kind: 'month', month };
  }
  if (parts.length === 3 && parts[2] === 'review') {
    return { kind: 'month-review', month };
  }
  if (parts.length === 4 && parts[2] === 'event') {
    const eventId = decodeEventSegment(parts[3]);
    if (eventId) {
      return { kind: 'event', eventId, scope: 'month', anchor: month };
    }
  }
  return null;
}

function matchDayPath(parts: readonly string[]): AppPathMatch | null {
  const date = parts[1];
  if (!date || !parseCivilDate(date)) {
    return null;
  }
  if (parts.length === 2) {
    return { kind: 'day', date };
  }
  const screen = parts[2];
  if (
    parts.length === 3 &&
    (screen === 'review' || screen === 'calendar' || screen === 'journal')
  ) {
    return { kind: 'day-view', date, screen: screen === 'review' ? 'period' : screen };
  }
  if (parts.length === 4 && parts[2] === 'event') {
    const eventId = decodeEventSegment(parts[3]);
    if (eventId) {
      return { kind: 'event', eventId, scope: 'day', anchor: date };
    }
  }
  return null;
}

function matchWeekPath(parts: readonly string[]): AppPathMatch | null {
  const week = parts[1];
  if (!week || !parseCivilDate(week)) {
    return null;
  }
  if (parts.length === 2) {
    return { kind: 'week', date: week };
  }
  if (parts.length === 4 && parts[2] === 'day' && parts[3] && parseCivilDate(parts[3])) {
    return { kind: 'week-day', week, date: parts[3] };
  }
  if (parts.length === 4 && parts[2] === 'event') {
    const eventId = decodeEventSegment(parts[3]);
    if (eventId) {
      return { kind: 'event', eventId, scope: 'week', anchor: week };
    }
  }
  return null;
}

function matchConnectionsPath(parts: readonly string[]): AppPathMatch | null {
  if (parts.length === 1) {
    return { kind: 'connections' };
  }
  const channel = parts[1];
  if (channel === 'messengers' && parts.length === 2) {
    return { kind: 'connect', channel: 'messengers' };
  }
  if (channel === 'siri') {
    if (parts.length === 2) {
      return { kind: 'connect', channel: 'siri', platform: 'ios' };
    }
    if (parts.length === 3 && (parts[2] === 'ios' || parts[2] === 'mac')) {
      return { kind: 'connect', channel: 'siri', platform: parts[2] };
    }
    return null;
  }
  if (channel === 'mcp') {
    if (parts.length === 2) {
      return { kind: 'connect', channel: 'mcp', assistant: 'chatgpt' };
    }
    const agent = APP_ASSISTANTS.find((key) => key === parts[2]);
    if (parts.length === 3 && agent) {
      return { kind: 'connect', channel: 'mcp', assistant: agent };
    }
    return null;
  }
  return null;
}

export function matchAppPath(pathname: string): AppPathMatch | null {
  if (pathname === '/' || pathname === '/index.html') {
    return { kind: 'home' };
  }
  if (!pathname.startsWith('/') || pathname.endsWith('/') || pathname.includes('//')) {
    return null;
  }
  const parts = pathname.slice(1).split('/');
  const head = parts[0];
  if (head === 'month') {
    return matchMonthPath(parts);
  }
  if (head === 'day') {
    return matchDayPath(parts);
  }
  if (head === 'stats' && parts.length === 3) {
    const view = parts[1];
    const date = parts[2];
    if ((view === 'month' || view === 'week' || view === 'day') && date && parseCivilDate(date)) {
      return { kind: 'stats', view, date };
    }
    return null;
  }
  if (head === 'week') {
    return matchWeekPath(parts);
  }
  if (head === 'event' && parts.length === 2) {
    const eventId = decodeEventSegment(parts[1]);
    if (eventId) {
      return { kind: 'event', eventId };
    }
  }
  if (pathname === RUBRIC_PATH) {
    return { kind: 'rubric' };
  }
  if (pathname === SETTINGS_PATH) {
    return { kind: 'settings' };
  }
  if (head === 'connections') {
    return matchConnectionsPath(parts);
  }
  return null;
}

export function isAppShellRoute(pathname: string): boolean {
  return matchAppPath(pathname) !== null;
}
