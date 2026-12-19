import { addDays, clippedCivilIso, parseCivilDate } from '../../../shared/civil-date.js';
import { sliceSafe } from '../../../shared/text.js';
import {
  calendarBounds,
  reflectionRanges,
  reflectionEvidence,
  type RecapPeriod,
} from './period-reflection.js';
import { fail } from '../../../shared/errors.js';
import { dailyTarget, periodTarget, type PointTarget } from '../../../shared/targets.js';
import type { BotStore } from '../../models/bot.js';

type Preview = Awaited<ReturnType<BotStore['calendar']['periodData']>>['activities'][number];

// Prefer distinct activities on different dates, leaving room for setbacks.
// The sample is evidence for the caption only. Totals always use the rollups.
function highlights(activities: Preview[], limit: number) {
  const ranked = [...activities].sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  const selected = new Set<Preview>();
  const dates = new Set<string>();
  const titles = new Set<string>();
  const negative = ranked.find((row) => row.points < 0);
  if (negative) {
    selected.add(negative);
    dates.add(negative.date);
    titles.add(negative.title);
  }
  for (const spread of [true, false]) {
    for (const item of ranked) {
      if (titles.has(item.title) || (spread && dates.has(item.date))) {
        continue;
      }
      selected.add(item);
      titles.add(item.title);
      dates.add(item.date);
      if (selected.size === limit) {
        break;
      }
    }
    if (selected.size === limit) {
      break;
    }
  }
  return [...selected].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

export async function periodStats(
  store: BotStore,
  period: RecapPeriod,
  date: string,
  now: Date = new Date(),
) {
  const day = parseCivilDate(date);
  if (!day) {
    fail('Invalid period date.');
  }
  const [calendarFormat, target] = await Promise.all([
    store.readCalendarFormat(),
    store.readTarget(),
  ]);
  const [start, end] = calendarBounds(period, day, calendarFormat?.weekStart);
  if (start.getUTCFullYear() < 1) {
    fail('Invalid period start.');
  }
  const layout: PointTarget['period'] =
    typeof period === 'number' ? (period === 1 ? 'day' : period <= 7 ? 'week' : 'month') : period;

  const ranges = reflectionRanges(
    period,
    { first: start, last: end },
    target,
    calendarFormat?.weekStart,
  );
  const from = clippedCivilIso(start);
  const to = clippedCivilIso(end);
  const data = await store.calendar.periodData(from, to, ranges.historyFrom, ranges.previousFrom);
  const { summaries, activities } = data;
  const byDate = new Map(summaries.map((row) => [row.date, row]));
  const days: { date: string; count: number; points: number; goal: number }[] = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, 1)) {
    const key = clippedCivilIso(cursor);
    if (days.at(-1)?.date !== key) {
      days.push({
        ...(byDate.get(key) ?? { date: key, count: 0, points: 0 }),
        goal: dailyTarget(target, cursor),
      });
    }
  }
  const eventCount = days.reduce((sum, row) => sum + row.count, 0);
  const totalPoints = days.reduce((sum, row) => sum + row.points, 0);
  const goal = periodTarget(target, start, end);
  const previews = (
    layout === 'day'
      ? activities.slice(0, 16)
      : highlights(activities, layout === 'month' ? 24 : 16)
  ).map((item) => ({ ...item, title: sliceSafe(item.title, 100) }));
  return {
    period: layout,
    ...(calendarFormat ? { calendarFormat } : {}),
    ...(typeof period === 'number' ? { rollingDays: period } : {}),
    from,
    to,
    eventCount,
    totalPoints,
    target: goal,
    configuredTarget: target,
    pointsRemaining: Math.max(0, Number((goal - totalPoints).toFixed(8))),
    loggedDays: days.filter((row) => row.count > 0).length,
    daysMeetingGoal: days.filter((row) => row.points >= row.goal).length,
    usesDefaultTarget: target.usesDefaultTarget,
    days,
    reflectionEvidence: reflectionEvidence(data, ranges, now),
    ...(layout === 'day'
      ? { activities: previews, omittedActivities: eventCount - previews.length }
      : { sampleActivities: previews }),
  };
}
