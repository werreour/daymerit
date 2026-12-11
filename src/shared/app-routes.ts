export const APP_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const APP_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const APP_ASSISTANTS = ['chatgpt', 'grok', 'claude', 'agents', 'other'] as const;
export const APP_SIRI_PLATFORMS = ['ios', 'mac'] as const;

export const MAX_EVENT_ID_LENGTH = 100;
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

export type AppPathMatch =
  | { kind: 'home' }
  | { kind: 'month'; month: string }
  | { kind: 'month-review'; month: string }
  | { kind: 'day'; date: string }
  | { kind: 'week'; date: string }
  | { kind: 'week-day'; week: string; date: string }
  | { kind: 'event'; eventId: string; scope?: 'day' | 'week' | 'month'; anchor?: string }
  | { kind: 'rubric' }
  | { kind: 'settings' }
  | { kind: 'connections' }
  | { kind: 'connect'; channel: 'messengers' }
  | { kind: 'connect'; channel: 'siri'; platform: 'ios' | 'mac' }
  | { kind: 'connect'; channel: 'mcp'; assistant: string };

function isValidMonth(value: string): boolean {
  return APP_MONTH_RE.test(value) && !value.startsWith('0000');
}

function isValidDate(value: string): boolean {
  if (!APP_DATE_RE.test(value) || value.startsWith('0000')) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function matchMonthPath(parts: readonly string[]): AppPathMatch | null {
  const month = parts[1];
  if (!month || !isValidMonth(month)) {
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
  if (!date || !isValidDate(date)) {
    return null;
  }
  if (parts.length === 2) {
    return { kind: 'day', date };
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
  if (!week || !isValidDate(week)) {
    return null;
  }
  if (parts.length === 2) {
    return { kind: 'week', date: week };
  }
  if (parts.length === 4 && parts[2] === 'day' && parts[3] && isValidDate(parts[3])) {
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
    const agent = parts[2];
    if (parts.length === 3 && agent && (APP_ASSISTANTS as readonly string[]).includes(agent)) {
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
  if (head === 'week') {
    return matchWeekPath(parts);
  }
  if (head === 'event' && parts.length === 2) {
    const eventId = decodeEventSegment(parts[1]);
    if (eventId) {
      return { kind: 'event', eventId };
    }
  }
  if (head === 'rubric' && parts.length === 1) {
    return { kind: 'rubric' };
  }
  if (head === 'settings' && parts.length === 1) {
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
