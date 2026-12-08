import { getLanguage, getLocale } from '../i18n/register.js';
import type { Activity } from '../api.js';
export const oneDay = 86_400_000;
export const dayTarget = 20;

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
export const lisbonDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Lisbon',
  dateStyle: 'short',
});
export const today = new Date(lisbonDate.format(new Date()) + 'T00:00:00Z');
export const iso = (date: Date) => date.toISOString().slice(0, 10);
export const shift = (date: Date, days: number) => new Date(+date + days * oneDay);
export const weekStart = (date: Date) => shift(date, -((date.getUTCDay() + 6) % 7));
export const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString(getLocale(), { ...options, timeZone: 'UTC' });
export const capitalize = (value: string) => (value[0] || '').toUpperCase() + value.slice(1);
export const signed = (points: number) =>
  points > 0 ? '+' + points : String(points).replace('-', '−');
export const shortDate = (date: Date) => format(date, { day: 'numeric', month: 'long' });
export function calendarDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export function bounds({ view, anchor }: Pick<Route, 'view' | 'anchor'>): [Date, Date] {
  if (view === 'day') return [anchor, anchor];
  if (view === 'week') {
    const start = weekStart(anchor);
    return [start, shift(start, 6)];
  }
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  return [calendarDate(year, month, 1), calendarDate(year, month + 1, 0)];
}

export function rangeTitle(view: View, start: Date, end: Date) {
  if (view === 'month') return capitalize(format(start, { month: 'long' }));
  if (view === 'day') return shortDate(start);
  return new Intl.DateTimeFormat(getLocale(), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatRange(start, end);
}

export function panelKind(route: Route | undefined) {
  if (!route) return 'calendar';
  return route.screen === 'calendar' && route.view === 'week' ? 'period' : route.screen;
}

export type View = 'day' | 'week' | 'month';
export type Screen = 'calendar' | 'journal' | 'stats' | 'period' | 'rubric' | 'event' | 'connect';
export interface Route {
  view: View;
  anchor: Date;
  monthAnchor?: Date | undefined;
  screen: Screen;
  event?: Activity | undefined;
  assistant?: string | undefined;
}
