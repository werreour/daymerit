import type { WeekStart } from '../../../shared/calendar-format.js';
import { sliceSafe } from '../../../shared/text.js';
import {
  startOfWeek,
  addDays,
  clippedCivilIso,
  DAY_MS,
  monthBounds,
  parseCivilDate,
} from '../../../shared/civil-date.js';
import { periodTarget, type PointTarget } from '../../../shared/targets.js';
import { formatDateTimeInZone, isValidTimeZone } from '../../../shared/time-zone.js';
import type { BotStore } from '../../models/bot.js';
import { BOT_PERIOD_SUMMARY_LIMIT } from '../../models/activity-search.js';

type Data = Awaited<ReturnType<BotStore['calendar']['periodData']>>;
export type RecapPeriod = PointTarget['period'] | number;
type Entries = Data['priorActivities'];

export function calendarBounds(
  period: RecapPeriod,
  day: Date,
  weekStart: WeekStart = 'monday',
): [Date, Date] {
  if (typeof period === 'number') {
    return [addDays(day, 1 - period), day];
  }
  if (period === 'month') {
    return monthBounds(day);
  }
  if (period === 'week') {
    const first = startOfWeek(day, weekStart);
    return [first, addDays(first, 6)];
  }
  return [day, day];
}

function previousPeriods(period: RecapPeriod, start: Date, weekStart: WeekStart) {
  const count = typeof period === 'number' ? 1 : { day: 7, week: 4, month: 3 }[period];
  const ranges = [];
  let cursor = start;
  for (let i = 0; i < count; i++) {
    const [first, last] = calendarBounds(period, addDays(cursor, -1), weekStart);
    if (first.getUTCFullYear() < 1) {
      break;
    }
    ranges.push({ first, last });
    cursor = first;
  }
  return ranges;
}

type Range = { first: Date; last: Date };

export function reflectionRanges(
  period: RecapPeriod,
  range: Range,
  target: PointTarget,
  weekStart: WeekStart = 'monday',
) {
  const { first, last } = range;
  const history = previousPeriods(period, first, weekStart);
  const [cycleStart] = calendarBounds(target.period, first, weekStart);
  const cycles = previousPeriods(target.period, cycleStart, weekStart);
  const earliest = Math.min(+(history.at(-1)?.first ?? first), +(cycles.at(-1)?.first ?? first));
  // A week crossing into another month can exceed the summary query bound.
  const historyFrom = clippedCivilIso(
    new Date(Math.max(earliest, +addDays(last, 1 - BOT_PERIOD_SUMMARY_LIMIT))),
  );
  const previousFrom = clippedCivilIso(history[0]?.first ?? first);
  return { period, range, history, target, historyFrom, previousFrom, weekStart };
}

function summarize({ first, last }: Range, summaries: Data['summaries'], target: PointTarget) {
  const from = clippedCivilIso(first);
  const to = clippedCivilIso(last);
  const rows = summaries.filter((row) => row.date >= from && row.date <= to && row.count > 0);
  return {
    from,
    to,
    loggedDays: rows.length,
    calendarDays: 1 + (+last - +first) / DAY_MS,
    eventCount: rows.reduce((sum, row) => sum + row.count, 0),
    points: rows.length ? rows.reduce((sum, row) => sum + row.points, 0) : null,
    atCurrentTarget: periodTarget(target, first, last),
  };
}

function currentPace(data: Data, start: Date, end: Date, target: PointTarget, today: Date) {
  const elapsed = summarize({ first: start, last: today }, data.summaries, target);
  const points = elapsed.points ?? 0;
  const daysLeft = (+end - +today) / DAY_MS;
  const remaining = Math.max(0, periodTarget(target, start, end) - points);
  const todayPoints = data.summaries.find((row) => row.date === elapsed.to && row.count)?.points;
  const beforeTarget = periodTarget(target, start, addDays(today, -1));
  return {
    through: elapsed.to,
    points,
    targetThroughToday: elapsed.atCurrentTarget,
    daysAfterToday: daysLeft,
    averageNeededAfterToday: daysLeft ? Math.ceil((remaining / daysLeft) * 100) / 100 : null,
    ...(todayPoints !== undefined && today > start && elapsed.loggedDays === elapsed.calendarDays
      ? {
          todayPoints,
          balanceBeforeToday: Number((points - todayPoints - beforeTarget).toFixed(8)),
          balanceThroughToday: Number((points - elapsed.atCurrentTarget).toFixed(8)),
        }
      : {}),
  };
}

// Group only literal labels. A shared "Project · detail" prefix is evidence
// of a shared label, never a guess about a category, effort or elapsed time.
function groupEntries(activities: Entries) {
  const groups = new Map<string, { points: number; count: number; dates: Set<string> }>();
  for (const activity of activities) {
    const title = activity.title.split(' · ', 1)[0]?.trim() || activity.title;
    const group = groups.get(title) ?? { points: 0, count: 0, dates: new Set<string>() };
    group.points += activity.points;
    group.count++;
    group.dates.add(activity.date);
    groups.set(title, group);
  }
  return groups;
}

function contributions(activities: Entries, eventCount: number) {
  if (activities.length !== eventCount) {
    return null;
  }
  const leadingTitles = [...groupEntries(activities)]
    .sort((a, b) => Math.abs(b[1].points) - Math.abs(a[1].points))
    .slice(0, 12)
    .map(([title, group]) => ({
      title: sliceSafe(title, 100),
      points: group.points,
      count: group.count,
      loggedDays: group.dates.size,
    }));
  const earned = activities.reduce((sum, row) => sum + Math.max(0, row.points), 0);
  const deductions = activities.reduce((sum, row) => sum + Math.min(0, row.points), 0);
  return { earned, deductions, leadingTitles };
}

function windowGroups(activities: Entries, window: ReturnType<typeof summarize>) {
  const rows = activities.filter((row) => row.date >= window.from && row.date <= window.to);
  return rows.length === window.eventCount ? groupEntries(rows) : null;
}

function focusChanges(
  data: Data,
  current: ReturnType<typeof summarize>,
  previous: ReturnType<typeof summarize>,
) {
  const after = windowGroups(data.activities, current);
  const before = windowGroups(data.priorActivities, previous);
  if (!after || !before) {
    return null;
  }
  const changes = [...new Set([...after.keys(), ...before.keys()])].map((title) => {
    const a = after.get(title);
    const b = before.get(title);
    const points = a?.points ?? 0;
    const previousPoints = b?.points ?? 0;
    return {
      title: sliceSafe(title, 100),
      points,
      previousPoints,
      change: points - previousPoints,
      loggedDays: a?.dates.size ?? 0,
      previousLoggedDays: b?.dates.size ?? 0,
    };
  });
  const ranked = changes.sort((a, b) => b.change - a.change);
  return [
    ...ranked.filter((row) => row.change > 0).slice(0, 4),
    ...ranked
      .filter((row) => row.change < 0)
      .reverse()
      .slice(0, 4),
  ];
}

function matchedPeriods(data: Data, elapsed: Range, prior: Range, target: PointTarget) {
  const offset = Math.min(+elapsed.last - +elapsed.first, +prior.last - +prior.first) / DAY_MS;
  const window = (first: Date) =>
    summarize({ first, last: addDays(first, offset) }, data.summaries, target);
  const current = window(elapsed.first);
  const previous = window(prior.first);
  if (current.points === null || previous.points === null) {
    return null;
  }
  return {
    current,
    previous,
    change: current.points - previous.points,
    focusChanges: focusChanges(data, current, previous),
  };
}

export function reflectionEvidence(
  data: Data,
  ranges: ReturnType<typeof reflectionRanges>,
  now: Date,
) {
  const { period, range, history, target, historyFrom, weekStart } = ranges;
  const { first, last } = range;
  const today = isValidTimeZone(data.timeZone)
    ? parseCivilDate(formatDateTimeInZone(now, data.timeZone).slice(0, 10))
    : undefined;
  const through = today && today < last ? today : last;
  const ongoing = today && today >= first && today <= last;
  const describe = (span: Range) => summarize(span, data.summaries, target);
  const previous = history[0];
  // Judge a weekly target by finished weeks even in a monthly recap.
  const next = today && through < today ? addDays(through, 1) : through;
  const [cycleStart] = calendarBounds(target.period, next, weekStart);
  const cycles = previousPeriods(target.period, cycleStart, weekStart).filter(
    (span) => clippedCivilIso(span.first) >= historyFrom,
  );
  return {
    contributions: contributions(data.activities, describe(range).eventCount),
    previousPeriods: history.map(describe),
    currentPace: ongoing ? currentPace(data, first, last, target, today) : null,
    matchedPeriods:
      previous && today && through >= first
        ? matchedPeriods(data, { first, last: through }, previous, target)
        : null,
    ...(target.period !== period && today && through >= first
      ? { completedTargetPeriods: cycles.map(describe) }
      : {}),
  };
}
