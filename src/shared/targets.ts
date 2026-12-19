import { DAY_MS, monthBounds } from './civil-date.js';
import * as z from 'zod';

export const pointTargetSchema = z.strictObject({
  period: z.enum(['day', 'week', 'month']),
  points: z.number().min(0.01).max(100000).multipleOf(0.01),
});
export type PointTarget = z.infer<typeof pointTargetSchema>;
export type TargetSettings = PointTarget & { usesDefaultTarget: boolean };
export const DEFAULT_TARGET: TargetSettings = {
  period: 'day',
  points: 20,
  usesDefaultTarget: true,
};

export function dailyTarget(target: PointTarget, date: Date): number {
  if (target.period === 'day') {
    return target.points;
  }
  if (target.period === 'week') {
    return target.points / 7;
  }
  const [, monthEnd] = monthBounds(date);
  return target.points / monthEnd.getUTCDate();
}

// Calendar periods contain at most 31 dates. Split weeks across month boundaries naturally.
export function periodTarget(target: PointTarget, start: Date, end: Date): number {
  let total = 0;
  for (let day = +start; day <= +end; day += DAY_MS) {
    total += dailyTarget(target, new Date(day));
  }
  return Math.round(total * 100000000) / 100000000;
}
