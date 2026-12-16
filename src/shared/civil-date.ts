import type { WeekStart } from './calendar-format.js';

export function startOfWeek(date: Date, first: WeekStart) {
  return first === 'sunday' ? addDays(date, -date.getUTCDay()) : monday(date);
}

export const DAY_MS = 86_400_000;

export function civilDate(year: number, month: number, day: number): Date {
  // Date.UTC maps years 0–99 into the 1900s. Keep real years and allow month rollover.
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

export const civilIso = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (date: Date, count: number) => new Date(+date + count * DAY_MS);
export const monday = (date: Date) => addDays(date, -((date.getUTCDay() + 6) % 7));

export function monthBounds(date: Date): [Date, Date] {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return [civilDate(year, month, 1), civilDate(year, month + 1, 0)];
}

export function parseCivilDate(value: string | null): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    return undefined;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && civilIso(date) === value ? date : undefined;
}

export function isCivilMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
}

export function clippedCivilIso(date: Date): string {
  const year = date.getUTCFullYear();
  if (year < 1) {
    return '0001-01-01';
  }
  return year > 9999 ? '9999-12-31' : civilIso(date);
}
