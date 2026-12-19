import { calendarFormatSchema, clockTime } from '../../../shared/calendar-format.js';
import { z } from 'zod';
import { localeForLanguage, normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { eventFields } from '../../../shared/schemas.js';
import { pointTargetSchema } from '../../../shared/targets.js';
import type { ModelItem } from './ai-types.js';
import { parseJsonObject } from './state-budget.js';

const day = z.object({
  date: z.iso.date(),
  points: z.int(),
  count: z.int().nonnegative(),
  goal: z.number().positive(),
});
const stats = z.object({
  calendarFormat: calendarFormatSchema.optional(),
  period: pointTargetSchema.shape.period,
  rollingDays: z.int().min(1).max(31).optional(),
  from: z.iso.date(),
  to: z.iso.date(),
  totalPoints: z.int(),
  target: z.number().positive(),
  eventCount: z.int().nonnegative(),
  days: z.array(day).min(1).max(31),
  activities: z
    .array(z.object({ time: eventFields.time, points: z.int() }))
    .max(16)
    .optional(),
});

export type Statistics = z.infer<typeof stats>;

export function statisticsForReply(state: ModelItem[]) {
  const last = state.findLast((item) => item.type === 'function_call_output');
  const call = state.find(
    (item) => item.type === 'function_call' && item.call_id === last?.call_id,
  );
  if (!last || call?.name !== 'period_stats') {
    return undefined;
  }
  return stats.safeParse(parseJsonObject(last.output)).data;
}

const ink = '#1d2722';
const muted = '#56655c';
const forest = '#112219';
const lime = '#d7edaf';
const green = '#486b40';
const red = '#93453d';
const paper = '#f7f9f6';

function rect(x: number, y: number, width: number, height: number, color: string, r = 0) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}" fill="${color}"/>`;
}

// Only formatted numbers, dates and fixed brand copy reach the renderer.
function label(x: number, y: number, size: number, text: string, color = ink, anchor = 'start') {
  const value = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}">${value}</text>`;
}

export function periodLabel(data: Statistics, locale: string) {
  const month = data.period === 'month' && !data.rollingDays;
  const start = new Date(data.from);
  const end = new Date(data.to);
  const order = data.calendarFormat?.date;
  if (!month && order === 'ymd') {
    return data.from === data.to ? data.from : `${data.from} – ${data.to}`;
  }
  const numeric =
    !month &&
    order &&
    !locale.startsWith('en') &&
    (order === 'mdy' || locale.startsWith('ja') || locale.startsWith('zh'));
  const dateLocale =
    order && (numeric || locale.startsWith('en')) ? (order === 'mdy' ? 'en-US' : 'en-GB') : locale;
  const format = new Intl.DateTimeFormat(dateLocale, {
    timeZone: 'UTC',
    year: 'numeric',
    month: numeric ? '2-digit' : data.period === 'day' || month ? 'long' : 'short',
    ...(month ? {} : { day: 'numeric' }),
  });
  return format.formatRange(start, end);
}

function numberText(value: number, locale: string) {
  const precision = value < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 };
  return new Intl.NumberFormat(locale, { ...precision, useGrouping: false }).format(value);
}

function header(data: Statistics, title: string, locale: string) {
  const ratio = data.totalPoints / data.target;
  const total = String(data.totalPoints);
  const goal = numberText(data.target, locale);
  const size = Math.min(94, Math.floor(460 / (total.length * 0.68 + goal.length * 0.33 + 1)));
  const percent = ratio < 1 && ratio >= 0.995 ? '<100%' : `${Math.round(ratio * 100)}%`;
  const width = Math.min(728, Math.max(0, 728 * ratio));
  return [
    rect(24, 24, 792, 246, forest, 38),
    label(56, 85, title.length > 26 ? 26 : 32, title, '#ffffff'),
    rect(610, 54, 38, 38, lime, 10),
    '<path d="M625 66V80 M618 73H632" stroke="#344d2b" stroke-width="4" stroke-linecap="round"/><circle cx="640" cy="73" r="3" fill="#344d2b"/>',
    label(660, 82, 26, 'Daymerit', lime),
    label(52, 199, size, total, '#ffffff'),
    label(64 + total.length * size * 0.67, 196, size * 0.47, `/ ${goal}`, lime),
    label(784, 191, Math.min(46, Math.floor(270 / percent.length)), percent, lime, 'end'),
    rect(56, 227, 728, 9, '#35483d', 5),
    rect(56, 227, width, 9, lime, 5),
  ].join('');
}

function columns(data: Statistics, locale: string) {
  const weekday = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' });
  function dayLabel(date: Date) {
    const short = weekday.format(date).replace('.', '');
    // Some Portuguese locales return full words even for a short weekday.
    return locale.startsWith('pt') ? short.slice(0, 3) : short;
  }
  if (data.period === 'day') {
    const activities = data.activities ?? [];
    if (!activities.length || activities.length !== data.eventCount) {
      return [
        {
          points: data.totalPoints,
          count: data.eventCount,
          goal: data.target,
          caption: dayLabel(new Date(data.from)),
        },
      ];
    }
    const times = new Map<string, number>();
    let points = 0;
    for (const item of activities) {
      points += item.points;
      times.set(item.time.slice(0, 5), points);
    }
    return [...times].map(([time, sum], index) => {
      const limit = data.calendarFormat?.time === '12h' ? 4 : 7;
      const show = times.size <= limit || index % Math.ceil(times.size / limit) === 0;
      return {
        points: sum,
        count: 1,
        goal: data.target,
        caption: show ? clockTime(time, data.calendarFormat?.time ?? '24h') : '',
      };
    });
  }
  return data.days.map((row) => {
    const date = new Date(row.date);
    const short = dayLabel(date);
    const dayOfMonth = String(date.getUTCDate());
    // Japanese 月 alone after a number reads as a month, e.g. 1月.
    const dated = locale.startsWith('ja') ? `${dayOfMonth}(${short})` : `${dayOfMonth} ${short}`;
    const caption = data.period === 'month' || data.rollingDays ? dated : short;
    return {
      points: row.points,
      count: row.count,
      goal: row.goal,
      caption,
    };
  });
}

type Column = ReturnType<typeof columns>[number];

interface ChartMark {
  item: Column;
  x: number;
  y: (score: number) => number;
  day: boolean;
  height: number;
  base: number;
}
function drawMark(mark: ChartMark, next: Column | undefined, step: number, width: number) {
  const { item, x, y, day, height, base } = mark;
  if (!item.count) {
    return '';
  }
  const score = item.points;
  const color = score < 0 ? red : score >= item.goal ? green : '#b8d29a';
  if (!day) {
    return rect(x - width / 2, base, width, Math.max(3, height), color, Math.min(10, width / 3));
  }
  const line = next
    ? `<path d="M${x} ${y(score)} L${x + step} ${y(next.points)}" stroke="${green}" stroke-width="5"/>`
    : '';
  return `${
    line
  }<circle cx="${x}" cy="${y(score)}" r="10" fill="${color}" stroke="${forest}" stroke-width="3"/>`;
}

function scoreLabel({ item, x, y, day, height, base }: ChartMark) {
  const score = item.points;
  const value = item.count ? String(score) : '–';
  const position = score < 0 ? y(score) + 34 : y(score) - 20;
  const crossesGoal = position > y(item.goal) - 6 && position < y(item.goal) + 28;
  // Keep near misses on the same side of the goal as the top of the bar.
  const inside = crossesGoal && !day && score > 0 && height >= 40;
  const baseline = inside ? base + 30 : crossesGoal ? y(item.goal) - 16 : position;
  return label(
    x,
    baseline,
    Math.min(28, (inside ? 80 : 110) / value.length),
    value,
    score < 0 ? red : ink,
    'middle',
  );
}

function chart(items: Column[], data: Statistics, locale: string, top: number, bottom: number) {
  const month = data.period === 'month';
  const y = (value: number) =>
    (month ? 148 : 526) - ((month ? 94 : 176) * (value - bottom)) / (top - bottom);
  const step = 642 / (month ? 7 : items.length);
  const width = Math.min(62, step * 0.72);
  const bars = [];
  let path = `M48 ${y(items[0]?.goal ?? data.target)}`;
  for (const [index, item] of items.entries()) {
    const x = 52 + step * (index + 0.5);
    const score = item.points;
    const mark = {
      item,
      x,
      y,
      day: data.period === 'day',
      height: Math.abs(y(score) - y(0)),
      base: score < 0 ? y(0) : y(score),
    };
    bars.push(drawMark(mark, items[index + 1], step, width));
    if (items.length <= 8) {
      bars.push(scoreLabel(mark));
    }
    const captionSize =
      month || data.rollingDays ? Math.min(22, Math.floor(135 / item.caption.length)) : 23;
    bars.push(label(x, month ? 210 : 602, captionSize, item.caption, muted, 'middle'));
    path += ` V${y(item.goal)} H${52 + step * (index + 1)}`;
  }
  if (month) {
    path += ' H694';
  }
  const goal = items.at(-1)?.goal ?? data.target;
  const goalText = numberText(goal, locale);
  return [
    rect(48, y(0), 654, 2, '#d9e3d8'),
    `<path d="${path}" fill="none" stroke="#112219" stroke-width="3" stroke-dasharray="9 7"/>`,
    ...bars,
    rect(706, y(goal) - 21, 90, 42, lime, 20),
    label(751, y(goal) + 8, Math.min(25, 114 / goalText.length), goalText, forest, 'middle'),
  ].join('');
}

export function statisticsSvg(data: Statistics, language: string) {
  const code = normalizeLanguageOrName(language);
  const locale = localeForLanguage(code);
  const title = periodLabel(data, locale);
  const items = columns(data, locale);
  const top = Math.max(...items.flatMap((item) => [item.points, item.goal]));
  const bottom = Math.min(0, ...items.map((item) => item.points));
  const month = data.period === 'month';
  const rows = month ? Math.ceil(items.length / 7) : 1;
  const height = month ? 314 + rows * 234 : 640;
  const charts = [];
  for (let i = 0; i < rows; i++) {
    const row = month ? items.slice(i * 7, i * 7 + 7) : items;
    const offset = month ? 290 + i * 234 : 0;
    charts.push(
      `<g transform="translate(0 ${offset})">${chart(row, data, locale, top, bottom)}</g>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="${height}" font-family="Onest">${rect(0, 0, 840, height, paper)}${header(data, title, locale)}${charts.join('')}</svg>`;
}
