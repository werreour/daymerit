import { isValidTimeZone } from '../../shared/time-zone.js';
import { getLanguage, getLocale, t } from '../i18n/register.js';
import type { Activity } from '../api/calendar.js';
export const oneDay = 86_400_000;

export const weekdayNames = () =>
  getLanguage() === 'pt'
    ? ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.']
    : Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(getLocale(), { weekday: 'short', timeZone: 'UTC' }).format(
          new Date(Date.UTC(2026, 0, 5 + i)),
        ),
      );
export const scoreLabels = {
  day: 'Points for the day',
  week: 'Points for the week',
  month: 'Points for the month',
};
let timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
let dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });

export function setCalendarTimeZone(value: string) {
  if (value === timeZone || !isValidTimeZone(value)) {
    return;
  }
  timeZone = value;
  dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' });
}

// A fresh day value is required after midnight in a long-lived cached app.
export function today(now = new Date()): Date {
  const date = dayFormatter.format(now);
  return new Date(`${date}T00:00:00Z`);
}

export function todayInTimeZone(tz: string, now = new Date()): Date {
  const formatter = isValidTimeZone(tz)
    ? new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short' })
    : dayFormatter;
  return new Date(`${formatter.format(now)}T00:00:00Z`);
}
export const iso = (date: Date) => date.toISOString().slice(0, 10);
export const shift = (date: Date, days: number) => new Date(+date + days * oneDay);
export const weekStart = (date: Date) => shift(date, -((date.getUTCDay() + 6) % 7));
export const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString(getLocale(), { ...options, timeZone: 'UTC' });
export const capitalize = (value: string) => (value[0] || '').toUpperCase() + value.slice(1);
interface MonthYearPart {
  type: 'month' | 'year';
  value: string;
}

export function monthYearParts(date: Date): MonthYearPart[] {
  const formatted = new Intl.DateTimeFormat(getLocale(), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(date);
  const parts: MonthYearPart[] = [];
  let prefix = '';
  for (const part of formatted) {
    if (part.type === 'month' || part.type === 'year') {
      const value = part.type === 'month' ? capitalize(part.value) : part.value;
      parts.push({ type: part.type, value: `${prefix}${value}` });
      prefix = '';
      continue;
    }
    // Keep localized year suffixes styled with the numeric year.
    const previous = parts.at(-1);
    if (previous?.type === 'year') {
      previous.value += part.value;
    } else {
      prefix += part.value;
    }
  }
  const last = parts.at(-1);
  if (prefix && last) {
    last.value += prefix;
  }
  return parts;
}
export const signed = (points: number) =>
  points > 0 ? `+${points}` : String(points).replace('-', '−');
export const shortDate = (date: Date) => format(date, { day: 'numeric', month: 'long' });
export function calendarDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export function bounds({ view, anchor }: Pick<Route, 'view' | 'anchor'>): [Date, Date] {
  if (view === 'day') {
    return [anchor, anchor];
  }
  if (view === 'week') {
    const start = weekStart(anchor);
    return [start, shift(start, 6)];
  }
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  return [calendarDate(year, month, 1), calendarDate(year, month + 1, 0)];
}

export function rangeTitle(view: View, start: Date, end: Date) {
  if (view === 'month') {
    return capitalize(format(start, { month: 'long' }));
  }
  if (view === 'day') {
    return shortDate(start);
  }
  return new Intl.DateTimeFormat(getLocale(), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatRange(start, end);
}

export function panelKind(route: Route | undefined) {
  if (!route) {
    return 'calendar';
  }
  return route.screen === 'calendar' && route.view === 'week' ? 'period' : route.screen;
}

export interface EventWindow {
  key: string;
  from: string;
  to: string;
}

export function visibleMonthForRoute(route: Route): string {
  return iso(route.monthAnchor ?? route.anchor).slice(0, 7);
}

export function eventWindowForRoute(route: Route): EventWindow | null {
  const kind = panelKind(route);
  if (kind === 'journal') {
    const day = iso(route.anchor);
    return { key: `${day}..${day}`, from: day, to: day };
  }
  if (kind === 'period') {
    const [start, end] = bounds(route);
    const from = iso(start);
    const to = iso(end);
    return { key: `${from}..${to}`, from, to };
  }
  return null;
}

export type View = 'day' | 'week' | 'month';
export type Screen = 'calendar' | 'journal' | 'stats' | 'period' | 'rubric' | 'event' | 'connect';
export type ConnectChannel = 'messengers' | 'siri' | 'mcp';
export type SiriPlatform = 'ios' | 'mac';
export interface Route {
  view: View;
  anchor: Date;
  monthAnchor?: Date | undefined;
  screen: Screen;
  event?: Activity | undefined;
  eventId?: string | undefined;
  channel?: ConnectChannel | undefined;
  assistant?: string | undefined;
  platform?: SiriPlatform | undefined;
}

export function pointSummary(points: number): string {
  return t('{points} points', { points: signed(points), count: Math.abs(points) });
}
