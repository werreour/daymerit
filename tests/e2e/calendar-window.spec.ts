import { test, expect, type Page } from '@playwright/test';
import { encodeEventCursor, type CalendarDaySummary } from '../../src/shared/calendar-api.js';
import {
  accountHeader,
  calendarProfile as makeProfile,
  deferred,
  makeEvent,
  heldRequest,
} from './support/api.js';
async function mockRubric(page: Page) {
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
}

test('boot loads only visible month overview without fetching event history, and month arrows load new/empty months', async ({
  page,
}) => {
  const calendarCalls: Array<{ month: string; account: string | undefined }> = [];
  const eventCalls: string[] = [];
  const monthDays: Record<string, CalendarDaySummary[]> = {
    '2026-11': [{ date: '2026-11-18', points: 7, count: 1 }],
    '2026-12': [
      { date: '2026-12-05', points: 4, count: 1 },
      { date: '2026-12-06', points: 0, count: 2 },
    ],
    '2027-01': [],
  };
  const populatedMonths = ['2026-11', '2026-12'];

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await mockRubric(page);
  await page.route('**/api/calendar**', (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '';
    calendarCalls.push({ month, account: route.request().headers()[accountHeader] });
    return route.fulfill({
      json: {
        month,
        days: monthDays[month] ?? [],
        months: populatedMonths,
        snapshot: 1,
      },
    });
  });
  await page.route('**/api/events**', (route) => {
    eventCalls.push(route.request().url());
    return route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('#range')).toHaveText('December');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveText('+4');
  // Zero-point days with count > 0 still show 0.
  await expect(page.locator('[data-date="2026-12-06"] .date-points')).toHaveText('0');
  expect(calendarCalls).toEqual([{ month: '2026-12', account: 'user-1' }]);
  expect(eventCalls).toEqual([]);

  // Navigating to a previous month fetches only that month's overview.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.locator('#range')).toHaveText('November');
  await expect(page.locator('[data-date="2026-11-18"] .date-points')).toHaveText('+7');
  expect(eventCalls).toEqual([]);

  // Navigating forward to an empty month still renders cleanly and keeps populated months in the picker.
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('#range')).toHaveText('December');
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('#range')).toHaveText('January');
  await expect(page.locator('#range-year')).toHaveText('2027');
  await expect(page.locator('#dates .date-points')).toHaveCount(0);
  expect(eventCalls).toEqual([]);

  await page.locator('#pick-month').click();
  await expect(page.locator('#month-picker')).toBeVisible();
  await page.locator('#month-trigger').click();
  await expect(page.locator('#month-options [role="option"]')).toHaveCount(2);
});

for (const [view, trigger] of [
  ['day', '[data-date="2026-12-05"]'],
  ['week', '#dates [data-week]'],
  ['month', '#month-link'],
] as const) {
  test(`mobile ${view} sheet keeps its position when activities arrive`, async ({
    page,
    isMobile,
  }) => {
    if (!isMobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
    const activities = deferred();
    await page.route('**/api/events**', async (route) => {
      await activities.promise;
      await route.continue();
    });
    await page.goto('/?month=2026-12');
    const link = page.locator(trigger).first();
    if (isMobile) {
      await link.tap();
    } else {
      await link.click();
    }
    const sheet = page.locator('#side-panel');
    const bounds = () =>
      sheet.evaluate((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return [Math.round(top), Math.round(bottom)];
      });
    const scrollPosition = () =>
      sheet.evaluate((node) => ({
        page: window.scrollY,
        offset: node.scrollTop,
        height: node.scrollHeight,
        rows: Array.from(node.querySelectorAll('li'), (row) => row.offsetTop),
      }));
    let before: Awaited<ReturnType<typeof scrollPosition>>;
    const height = await page.evaluate(() => window.innerHeight);
    const position = [Math.round(height * 0.3), height];
    try {
      const loading = sheet.getByRole('status');
      await expect(loading).toHaveText('Loading your calendar…');
      await expect(loading.locator('[aria-hidden="true"]')).toBeVisible();
      await expect(loading.locator('li')).toHaveCount(view === 'day' ? 1 : 3);
      await expect.poll(bounds).toEqual(position);
      await sheet.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      before = await scrollPosition();
      if (view === 'week') {
        expect(before.offset).toBeGreaterThan(0);
      }
    } finally {
      activities.resolve();
    }
    await expect(sheet.locator('.event-row').first()).toBeVisible();
    await expect(sheet.getByRole('status')).toHaveCount(0);
    expect(await bounds()).toEqual(position);
    expect(await scrollPosition()).toEqual(before);
    await sheet.locator('.event-row').last().scrollIntoViewIfNeeded();
    await expect(sheet.locator('#panel-close')).toBeInViewport();
  });
}

test('period totals use overview summaries while event list lazily pages with opaque cursors and retry', async ({
  page,
}) => {
  const allEvents = Array.from({ length: 75 }, (_, index) =>
    makeEvent(
      `evt-${String(75 - index).padStart(3, '0')}`,
      index < 40 ? '2026-12-10' : '2026-12-03',
      `${String(Math.floor((74 - index) / 6)).padStart(2, '0')}:${String(((74 - index) % 6) * 10).padStart(2, '0')}`,
      2,
    ),
  );
  const page1 = allEvents.slice(0, 50);
  const page2 = allEvents.slice(50);
  const lastOfPage1 = page1.at(-1)!;
  const cursor1 = encodeEventCursor({
    date: lastOfPage1.date,
    time: lastOfPage1.time,
    id: lastOfPage1.id,
  });

  const eventRequests: Array<{
    from: string | null;
    to: string | null;
    cursor: string | null;
    snapshot: string | null;
    account: string | undefined;
  }> = [];
  let failNextPageOnce = true;

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await mockRubric(page);
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: {
        month: '2026-12',
        days: [
          { date: '2026-12-10', points: 80, count: 40 },
          { date: '2026-12-03', points: 70, count: 35 },
        ],
        months: ['2026-12'],
        snapshot: 4,
      },
    }),
  );
  await page.route('**/api/events**', (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('cursor');
    eventRequests.push({
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      cursor,
      snapshot: url.searchParams.get('snapshot'),
      account: route.request().headers()[accountHeader],
    });
    if (!cursor) {
      return route.fulfill({
        json: { events: page1, nextCursor: cursor1, snapshot: 4 },
      });
    }
    if (failNextPageOnce) {
      failNextPageOnce = false;
      return route.fulfill({ status: 500, json: { error: 'Temporary failure' } });
    }
    return route.fulfill({
      json: { events: page2, nextCursor: null, snapshot: 4 },
    });
  });

  await page.goto('/month/2026-12/review');
  // Stats show full overview total (150) even though only page 1 (50 events = 100 pts) is loaded.
  await expect(page.locator('#panel-content')).toContainText('150');
  await expect(page.locator('.event-row')).toHaveCount(50);
  expect(eventRequests).toEqual([
    { from: '2026-12-01', to: '2026-12-31', cursor: null, snapshot: null, account: 'user-1' },
  ]);

  // Scroll down to trigger lazy page 2 (fails once), then retry.
  await page.locator('#side-panel').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect(
    page.locator('#panel-content').getByRole('button', { name: 'Try again' }),
  ).toBeVisible();
  expect(eventRequests).toHaveLength(2);
  expect(eventRequests[1]).toEqual({
    from: '2026-12-01',
    to: '2026-12-31',
    cursor: cursor1,
    snapshot: '4',
    account: 'user-1',
  });

  await page.locator('#panel-content').getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.event-row')).toHaveCount(75);
  await expect(page.locator('[data-events-sentinel]')).toHaveCount(0);
});

test('event detail deep links resolve by /api/events/:id without fetching all history, and 404 falls back', async ({
  page,
}) => {
  const deepEvent = makeEvent('deep-42', '2026-10-14', '14:15', 6);
  const listCalls: string[] = [];
  const overviewCalls: string[] = [];
  const detailCalls: Array<{ path: string; account: string | undefined }> = [];

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await mockRubric(page);
  await page.route('**/api/calendar**', (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '';
    overviewCalls.push(month);
    return route.fulfill({
      json: {
        month,
        days: month === '2026-10' ? [{ date: '2026-10-14', points: 6, count: 1 }] : [],
        months: ['2026-10'],
        snapshot: 1,
      },
    });
  });
  await page.route('**/api/events/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    detailCalls.push({ path: pathname, account: route.request().headers()[accountHeader] });
    if (pathname === '/api/events/deep-42') {
      return route.fulfill({ json: { event: deepEvent } });
    }
    return route.fulfill({ status: 404, json: { error: 'Not found' } });
  });
  await page.route('**/api/events?*', (route) => {
    listCalls.push(route.request().url());
    return route.fulfill({ json: { events: [deepEvent], nextCursor: null, snapshot: 1 } });
  });

  await page.goto('/event/deep-42');
  await expect(page.locator('#range')).toHaveText('October');
  await expect(page.locator('#panel-content h2')).toHaveText('Activity deep-42');
  await expect(page.locator('.event-field')).toHaveCount(2);
  expect(detailCalls).toEqual([{ path: '/api/events/deep-42', account: 'user-1' }]);
  expect(listCalls).toEqual([]);
  expect(overviewCalls).toEqual(['2026-10']);

  // Navigating to a missing event ID falls back cleanly to the calendar view.
  await page.goto('/month/2026-10/event/missing-id');
  await expect(page.locator('#calendar-widget')).toBeVisible();
  await expect(page.locator('#panel-content')).toBeHidden();
});

test('rapid month navigation and account switches abort stale month reads without leaking data', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let activeAccount = 'account-a';
  const november = heldRequest(page);

  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: makeProfile(activeAccount) }),
  );
  await mockRubric(page);
  await page.route('**/api/calendar**', async (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    const expected = route.request().headers()[accountHeader];
    if (month === '2026-11' && expected === 'account-a') {
      await november.hold(route, {
        month: '2026-11',
        days: [{ date: '2026-11-10', points: 99, count: 1 }],
        months: ['2026-11', '2026-12'],
        snapshot: 1,
      });
      return;
    }
    const points = activeAccount === 'account-a' ? 5 : 3;
    const day = month === '2026-11' ? '2026-11-12' : '2026-12-05';
    await route.fulfill({
      json: {
        month,
        days: [{ date: day, points, count: 1 }],
        months: ['2026-11', '2026-12'],
        snapshot: 1,
      },
    });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveText('+5');

  // Navigate to November for Account A and hold its overview response in flight.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.locator('#range')).toHaveText('November');
  await november.reached;

  // Switch accounts via passive focus refresh before Account A's November overview finishes.
  activeAccount = 'account-b';
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.locator('[data-date="2026-11-12"] .date-points')).toHaveText('+3');

  // Release Account A's stale response and ensure its points (+99) never commit.
  await november.release();
  await expect(page.locator('[data-date="2026-11-12"] .date-points')).toHaveText('+3');
  await expect(page.locator('[data-date="2026-11-10"] .date-points')).toHaveCount(0);
});

test('rapid month navigation and panel switches abort stale month and event-page requests', async ({
  page,
}) => {
  const november = heldRequest(page);
  const secondPage = heldRequest(page);

  const decPage1 = Array.from({ length: 50 }, (_, index) =>
    makeEvent(
      `dec-${String(50 - index).padStart(2, '0')}`,
      '2026-12-05',
      `${String(Math.floor((49 - index) / 6)).padStart(2, '0')}:${String(((49 - index) % 6) * 10).padStart(2, '0')}`,
      1,
    ),
  );
  const lastDec = decPage1.at(-1)!;
  const decCursor = encodeEventCursor({ date: lastDec.date, time: lastDec.time, id: lastDec.id });
  const decDay6 = makeEvent('dec-day6', '2026-12-06', '11:00', 8);

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await mockRubric(page);
  await page.route('**/api/calendar**', async (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    if (month === '2026-11') {
      await november.hold(route, {
        month: '2026-11',
        days: [{ date: '2026-11-15', points: 42, count: 1 }],
        months: ['2026-10', '2026-11', '2026-12'],
        snapshot: 1,
      });
      return;
    }
    const days =
      month === '2026-10'
        ? [{ date: '2026-10-08', points: 6, count: 1 }]
        : [
            { date: '2026-12-05', points: 60, count: 60 },
            { date: '2026-12-06', points: 8, count: 1 },
          ];
    await route.fulfill({
      json: { month, days, months: ['2026-10', '2026-11', '2026-12'], snapshot: 1 },
    });
  });
  await page.route('**/api/events**', async (route) => {
    const url = new URL(route.request().url());
    const from = url.searchParams.get('from');
    const cursor = url.searchParams.get('cursor');
    if (cursor === decCursor) {
      await secondPage.hold(route, {
        events: [makeEvent('stale-page2', '2026-12-05', '00:00', 1)],
        nextCursor: null,
        snapshot: 1,
      });
      return;
    }
    if (from === '2026-12-06') {
      await route.fulfill({ json: { events: [decDay6], nextCursor: null, snapshot: 1 } });
      return;
    }
    await route.fulfill({ json: { events: decPage1, nextCursor: decCursor, snapshot: 1 } });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('#range')).toHaveText('December');

  // Rapidly click Previous twice: 2026-11 starts, then 2026-10 supersedes and aborts 2026-11.
  await page.getByRole('button', { name: 'Previous month' }).click();
  await november.reached;
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.locator('#range')).toHaveText('October');
  await expect(page.locator('[data-date="2026-10-08"] .date-points')).toHaveText('+6');
  await november.release();
  await expect(page.locator('#range')).toHaveText('October');
  await expect(page.locator('[data-date="2026-10-08"] .date-points')).toHaveText('+6');

  // Open Dec 5 journal, scroll to trigger page 2, then close/switch in-app before page 2 finishes.
  await page.goto('/day/2026-12-05');
  await expect(page.locator('.event-row')).toHaveCount(50);
  await page.locator('#side-panel').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await secondPage.reached;

  const closeVisible = await page.locator('#panel-close').isVisible();
  if (closeVisible) {
    await page.locator('#panel-close').click();
  }
  await page.locator('[data-date="2026-12-06"]').click();
  await expect(page.locator('.event-row')).toHaveCount(1);
  await expect(page.locator('.event-row').first()).toContainText('Activity dec-day6');
  await secondPage.release();
  await expect(page.locator('.event-row')).toHaveCount(1);
  await expect(page.locator('.event-row').first()).toContainText('Activity dec-day6');
});

test('neutral entries show an unsigned zero in the activity list and detail badge', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await mockRubric(page);
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: {
        month: '2026-12',
        months: ['2026-12'],
        days: [{ date: '2026-12-05', count: 1, points: 0 }],
        snapshot: 1,
      },
    }),
  );
  const event = makeEvent('appointment', '2026-12-05', '12:00', 0);
  await page.route('**/api/events**', (route) =>
    route.fulfill({ json: { events: [event], snapshot: 1, nextCursor: null } }),
  );
  await page.goto('/day/2026-12-05');
  const row = page.locator('.event-row').filter({ hasText: event.title });
  const zero = row.getByText('0', { exact: true });
  await expect(zero).toBeVisible();
  const day = page.locator('[data-date="2026-12-05"] .date-points');
  await expect(day).toHaveText('0');
  const muted = await day.evaluate((element) => getComputedStyle(element).color);
  await expect(zero).toHaveCSS('color', muted);
  await row.click();
  await expect(page.locator('.event-field')).toHaveCount(2);
  const badge = page.getByText('0', { exact: true }).filter({ visible: true }).last();
  await expect(badge).toHaveCSS('color', muted);
  await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(badge).toHaveCSS('box-shadow', /inset/);
});
