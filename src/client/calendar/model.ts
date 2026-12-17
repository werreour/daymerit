import {
  civilIso as iso,
  addDays as shift,
  startOfWeek,
  monthBounds,
} from '../../shared/civil-date.js';
export { civilDate as calendarDate, DAY_MS as oneDay } from '../../shared/civil-date.js';
export { iso, shift };
import { browserTimeZone, calendarFormat } from './preferences.js';
import { clockTime, type WeekStart } from '../../shared/calendar-format.js';
import { isValidTimeZone } from '../../shared/time-zone.js';
import {
  cachedDateFormatter,
  cachedWeekdayNames,
  monthLongFormatter,
  monthYearFormatter,
  shortDayFormatter,
  type DateFormatOptions,
} from '../i18n/formatters.js';
import { getLanguage, getLocale, t } from '../i18n/register.js';
import type { Activity } from '../api/calendar.js';

export const weekStart = (
  date: Date,
  first: WeekStart = calendarFormat.value?.weekStart ?? 'monday',
) => startOfWeek(date, first);
export const eventTime = (time: string) => clockTime(time, calendarFormat.value?.time ?? '24h');

export function weekdayNames() {
  const names = cachedWeekdayNames(getLanguage(), getLocale());
  return calendarFormat.value?.weekStart === 'sunday'
    ? [...names.slice(-1), ...names.slice(0, 6)]
    : names;
}
export const scoreLabels = {
  day: 'Points for the day',
  week: 'Points for the week',
  month: 'Points for the month',
};
let timeZone = browserTimeZone() || 'UTC';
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
export const format = (date: Date, options: DateFormatOptions) =>
  cachedDateFormatter(getLocale(), options).format(date);
export const capitalize = (value: string) => (value[0] || '').toUpperCase() + value.slice(1);
interface MonthYearPart {
  type: 'month' | 'year';
  value: string;
}

export function monthYearParts(date: Date): MonthYearPart[] {
  const formatted = monthYearFormatter(getLocale()).formatToParts(date);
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
export function calendarDayFormatter(order = calendarFormat.value?.date) {
  const locale = getLocale();
  if (!order) {
    return shortDayFormatter(locale);
  }
  if (order === 'ymd') {
    return cachedDateFormatter(['zh', 'ja'].includes(getLanguage()) ? locale : 'sv-SE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }
  if (getLanguage() === 'en') {
    return shortDayFormatter(order === 'mdy' ? 'en-US' : 'en-GB');
  }
  if (order === 'mdy' || ['zh', 'ja'].includes(getLanguage())) {
    return cachedDateFormatter(order === 'mdy' ? 'en-US' : 'en-GB', {
      month: '2-digit',
      day: '2-digit',
    });
  }
  return shortDayFormatter(locale);
}
export const shortDate = (date: Date) => calendarDayFormatter().format(date);
export function bounds(
  { view, anchor }: Pick<Route, 'view' | 'anchor'>,
  first?: WeekStart,
): [Date, Date] {
  if (view === 'day') {
    return [anchor, anchor];
  }
  if (view === 'week') {
    const start = weekStart(anchor, first);
    return [start, shift(start, 6)];
  }
  return monthBounds(anchor);
}

export function rangeTitle(view: View, start: Date, end: Date) {
  if (view === 'month') {
    return capitalize(monthLongFormatter(getLocale()).format(start));
  }
  if (view === 'day') {
    return shortDate(start);
  }
  if (calendarFormat.value?.date === 'ymd') {
    const last =
      start.getUTCFullYear() === end.getUTCFullYear()
        ? calendarDayFormatter()
            .formatToParts(end)
            .slice(2)
            .map(({ value }) => value)
            .join('')
        : shortDate(end);
    return `${shortDate(start)} – ${last}`;
  }
  return calendarDayFormatter().formatRange(start, end);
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

export function eventWindowForRoute(route: Route, first?: WeekStart): EventWindow | null {
  const kind = panelKind(route);
  if (kind === 'journal') {
    const day = iso(route.anchor);
    return { key: `${day}..${day}`, from: day, to: day };
  }
  if (kind === 'period') {
    const [start, end] = bounds(route, first);
    const from = iso(start);
    const to = iso(end);
    return { key: `${from}..${to}`, from, to };
  }
  return null;
}

export type View = 'day' | 'week' | 'month';
export type Screen = 'calendar' | 'journal' | 'stats' | 'period' | 'rubric' | 'event' | 'connect';
export type ModalScreen = 'settings' | 'connections';
export type ConnectChannel = 'messengers' | 'siri' | 'mcp';
export type SiriPlatform = 'ios' | 'mac';
export interface Route {
  view: View;
  anchor: Date;
  monthAnchor?: Date | undefined;
  screen: Screen;
  modal?: ModalScreen | undefined;
  event?: Activity | undefined;
  eventId?: string | undefined;
  channel?: ConnectChannel | undefined;
  assistant?: string | undefined;
  platform?: SiriPlatform | undefined;
}

export function pointSummary(points: number): string {
  return t('{points} points', { points: signed(points), count: Math.abs(points) });
}
