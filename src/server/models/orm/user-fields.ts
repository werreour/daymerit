import { sql } from 'drizzle-orm';
import type { CalendarFormat } from '../../../shared/calendar-format.js';
import { DEFAULT_TARGET, type PointTarget, type TargetSettings } from '../../../shared/targets.js';
import { users } from './schema.js';

export const calendarFields = {
  date_format: users.date_format,
  time_format: users.time_format,
  week_start: users.week_start,
};
export const targetFields = {
  target_period: users.target_period,
  target_hundredths: users.target_hundredths,
};

// Keep internal reporting flags out of sessions, public profiles and bot context.
export const userFields = {
  id: users.id,
  language: users.language,
  voice_language: users.voice_language,
  time_zone: users.time_zone,
  ...calendarFields,
  ...targetFields,
  created_at: users.created_at,
  theme: users.theme,
};

type Columns<T> = Pick<typeof users.$inferSelect, keyof T & keyof typeof users.$inferSelect>;

export function calendarFormat(row: Columns<typeof calendarFields>): CalendarFormat | null {
  const { date_format: date, time_format: time, week_start: weekStart } = row;
  return date && time && weekStart ? { date, time, weekStart } : null;
}
export function targetSettings(row: Columns<typeof targetFields>): TargetSettings {
  const { target_period: period, target_hundredths: amount } = row;
  return period && amount !== null
    ? { period, points: amount / 100, usesDefaultTarget: false }
    : { ...DEFAULT_TARGET };
}

export function asUser(row: Columns<typeof userFields>) {
  const { id, language, time_zone, voice_language, theme, created_at } = row;
  return {
    id,
    language,
    time_zone,
    voice_language,
    theme,
    created_at,
    calendar_format: calendarFormat(row),
    target: targetSettings(row),
  };
}

export function formatChanges(value: CalendarFormat, initialize: boolean) {
  return {
    date_format: initialize ? sql`coalesce(${users.date_format},${value.date})` : value.date,
    time_format: initialize ? sql`coalesce(${users.time_format},${value.time})` : value.time,
    week_start: initialize
      ? sql`coalesce(${users.week_start},${value.weekStart})`
      : value.weekStart,
  };
}

export function targetChanges(target: PointTarget) {
  return { target_period: target.period, target_hundredths: Math.round(target.points * 100) };
}
