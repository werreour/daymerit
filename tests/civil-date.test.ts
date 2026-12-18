import assert from 'node:assert/strict';
import {
  browserCalendarFormat,
  calendarFormat,
  initialCalendarFormat,
} from '../src/client/calendar/preferences.js';
import { clockTime } from '../src/shared/calendar-format.js';
import { test } from 'vitest';
import { matchAppPath } from '../src/shared/app-routes.js';
import { calendarMonthRange, isoDateSchema } from '../src/shared/calendar-api.js';
import { parseCivilDate, clippedCivilIso } from '../src/shared/civil-date.js';
import { calendarDate, iso, shift, bounds, rangeTitle } from '../src/client/calendar/model.js';
import { parseRoute } from '../src/client/calendar/route-url.js';

test.each(['0001-01-01', '0004-02-29', '0099-12-31', '2000-02-29', '2024-03-31', '9999-12-31'])(
  'UTC civil dates agree across wire, route and client for %s',
  (value) => {
    const date = parseCivilDate(value);
    assert.ok(date);
    assert.equal(isoDateSchema.parse(value), value);
    assert.equal(iso(date), value);
    const url = new URL(`https://example.test/day/${value}`);
    const route = parseRoute(url, new Map());
    assert.equal(+route.anchor, +date);
    assert.equal(route.screen, 'journal');
  },
);

test.each([
  '0000-02-29',
  '0099-02-29',
  '1900-02-29',
  '2024-02-30',
  '2024-04-31',
  '2024-13-01',
  '2024-01-00',
  '2024-1-01',
  '2024-01-01T00:00:00Z',
])('invalid civil date %s retains each boundary policy', (value) => {
  assert.equal(parseCivilDate(value), undefined);
  assert.equal(isoDateSchema.safeParse(value).success, false);
  const url = new URL(`https://example.test/day/${value}?month=0000-01`);
  assert.equal(matchAppPath(url.pathname), null);
  const now = calendarDate(2025, 0, 1);
  assert.equal(parseRoute(url, new Map(), { now }).anchor, now);
});

test('month and week arithmetic uses UTC throughout leap days, year rollovers and DST', () => {
  assert.equal(iso(calendarDate(99, 12, 1)), '0100-01-01');
  assert.equal(iso(shift(calendarDate(4, 1, 29), 1)), '0004-03-01');
  assert.deepEqual(bounds({ view: 'week', anchor: calendarDate(2025, 0, 1) }).map(iso), [
    '2024-12-30',
    '2025-01-05',
  ]);
  assert.deepEqual(bounds({ view: 'month', anchor: calendarDate(4, 1, 1) }).map(iso), [
    '0004-02-01',
    '0004-02-29',
  ]);
  for (const [month, day] of [
    [2, 10],
    [2, 31],
    [9, 27],
    [10, 3],
  ] as const) {
    const midnight = calendarDate(2024, month, day);
    assert.equal(+shift(midnight, 1) - +midnight, 86400000);
    assert.equal(shift(midnight, 1).getUTCHours(), 0);
  }
  assert.equal(clippedCivilIso(calendarDate(1, 0, 0)), '0001-01-01');
  assert.equal(calendarMonthRange('9999-12').to, '9999-12-31');
});

test('initial weeks start on Monday while date and time follow the browser', () => {
  for (const locale of ['en-US', 'pt-PT', 'pt-BR', 'ja-JP', 'de-DE', 'en', '??']) {
    assert.deepEqual(initialCalendarFormat(locale), {
      ...browserCalendarFormat(locale),
      weekStart: 'monday',
    });
  }
});

test('regional defaults use browser region and handle midnight and noon', () => {
  const eu = { date: 'dmy', time: '24h', weekStart: 'monday' };
  assert.deepEqual(browserCalendarFormat('de-DE'), eu);
  assert.deepEqual(browserCalendarFormat('en'), eu);
  assert.deepEqual(browserCalendarFormat('??'), eu);
  assert.deepEqual(browserCalendarFormat('en-US'), {
    date: 'mdy',
    time: '12h',
    weekStart: 'sunday',
  });
  for (const locale of ['ja-JP', 'ja', 'zh', 'zh-Hans']) {
    assert.equal(browserCalendarFormat(locale).date, 'ymd');
  }
  assert.equal(clockTime('00:05', '12h'), '12:05 AM');
  assert.equal(clockTime('12:15', '12h'), '12:15 PM');
  assert.equal(clockTime('19:05', '24h'), '19:05');
});

test('year-first week headings only repeat the year at a year boundary', () => {
  const saved = calendarFormat.value;
  try {
    calendarFormat.value = { date: 'ymd', time: '24h', weekStart: 'sunday' };
    const start = new Date('2026-12-06T12:00Z');
    assert.equal(rangeTitle('week', start, shift(start, 6)), '2026-12-06 – 12-12');
    assert.equal(rangeTitle('week', shift(start, 21), shift(start, 27)), '2026-12-27 – 2027-01-02');
  } finally {
    calendarFormat.value = saved;
  }
});
