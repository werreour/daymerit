import { test, expect } from '@playwright/test';
import { encodeEventCursor } from '../../src/shared/calendar-api.js';

import { calendarProfile as makeProfile, makeEvent, deferred, safeFulfill } from './support/api.js';

import { triggerPassiveRefresh } from './support/passive-refresh.js';
test('A11: Month picker allows touch pointerdown without immediate choose, reconciles live months, and closes listbox on cancel', async ({
  page,
}) => {
  let months: string[] = [];
  let snapshot = 1;

  await page.addInitScript(() => {
    localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify(['user-1']));
  });
  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/calendar**', (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    return route.fulfill({
      json: { month, days: [], months, snapshot },
    });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('#range')).toHaveText('December');
  await page.locator('#pick-month').click();
  await expect(page.locator('#month-picker')).toBeVisible();
  const openButton = page.getByRole('button', { name: 'Open', exact: true });
  await expect(openButton).toBeDisabled();

  // Populate availableMonths while the dialog is open.
  months = ['2026-10', '2026-11', '2026-12'];
  snapshot = 2;
  await triggerPassiveRefresh(page);
  await expect(page.locator('#month-value')).toHaveText('December 2026');
  await expect(openButton).toBeEnabled();

  // Open listbox; touch pointerdown and right-click pointerdown must not immediately choose.
  await page.locator('#month-trigger').click();
  await expect(page.locator('#month-options')).toBeVisible();
  const novOption = page.getByRole('option', { name: 'November 2026' });
  await novOption.evaluate((node) => {
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    node.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 2 }),
    );
  });
  await expect(page.locator('#month-options')).toBeVisible();
  await expect(page.locator('#month-value')).toHaveText('December 2026');

  // Pressing Escape closes the listbox first without closing the month picker sheet.
  await page.keyboard.press('Escape');
  await expect(page.locator('#month-options')).toBeHidden();
  await expect(page.locator('#month-picker')).toBeVisible();

  // Primary click chooses November 2026 and Open navigates cleanly.
  await page.locator('#month-trigger').click();
  await novOption.click();
  await expect(page.locator('#month-options')).toBeHidden();
  await expect(page.locator('#month-value')).toHaveText('November 2026');
  await openButton.click();
  await expect(page.locator('#month-picker')).toBeHidden();
  await expect(page.locator('#range')).toHaveText('November');
});

test('A20: SidePanel, MonthPickerDialog, and AssistantGuide react to background language updates with 304 calendar', async ({
  page,
  isMobile,
}) => {
  let language = 'en';

  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: makeProfile('user-1', { language }) }),
  );
  await page.route('**/api/calendar**', (route) => {
    if (route.request().headers()['if-none-match'] === '"cal-1"') {
      return route.fulfill({ status: 304 });
    }
    return route.fulfill({
      headers: { ETag: '"cal-1"' },
      json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 },
    });
  });
  await page.route('**/api/rubric', (route) => {
    if (route.request().headers()['if-none-match'] === '"rubric-1"') {
      return route.fulfill({ status: 304 });
    }
    return route.fulfill({
      headers: { ETag: '"rubric-1"' },
      json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' },
    });
  });

  await page.goto('/rubric?month=2026-12');
  await expect(page.locator('#panel-content h2')).toHaveText(
    isMobile ? 'Scoring guide' : 'How points work',
  );

  // Background language switch to German with 304 calendar & rubric updates SidePanel immediately.
  language = 'de';
  await triggerPassiveRefresh(page, 2500);
  await expect(page.locator('#panel-content h2')).toHaveText(
    isMobile ? 'Punkteregeln' : 'So funktionieren Punkte',
  );

  if (isMobile) {
    await page.locator('#panel-close').click();
  }

  // Open MonthPickerDialog and switch to French with 304 responses.
  await page.locator('#pick-month').click();
  await expect(page.locator('#month-picker-title')).toHaveText('Monat wählen');
  language = 'fr';
  await triggerPassiveRefresh(page, 5000);
  await expect(page.locator('#month-picker-title')).toHaveText('Choisir un mois');
  await page.keyboard.press('Escape');

  // Open AssistantGuide and switch to German with 304 responses.
  await page.goto('/connections/mcp?month=2026-12');
  await expect(page.locator('#assistant-screen h1')).toBeVisible();
  language = 'de';
  await triggerPassiveRefresh(page, 7500);
  await expect(page.locator('#assistant-screen h1')).toHaveText('Assistenten verbinden');
});

test('A23: SidePanel handles special-char event IDs, focuses back on mobile unresolved event, and binds initial sentinel root', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const observedRoots: Array<string | null> = [];
    (window as unknown as { __observedRoots: Array<string | null> }).__observedRoots =
      observedRoots;
    const NativeObserver = window.IntersectionObserver;
    window.IntersectionObserver = class extends NativeObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options);
        const root = options?.root;
        observedRoots.push(root instanceof Element ? root.id : null);
      }
    };
  });

  const specialId = 'ev"1\\2]3';
  const cursor = encodeEventCursor({ date: '2026-12-07', time: '09:00', id: specialId });
  const slowEventGate = deferred();

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: {
        month: '2026-12',
        days: [{ date: '2026-12-07', points: 5, count: 1 }],
        months: ['2026-12'],
        snapshot: 1,
      },
    }),
  );
  await page.route('**/api/events/ev-slow', async (route) => {
    await slowEventGate.promise;
    await safeFulfill(route, { json: { event: makeEvent('ev-slow', '2026-12-07', '10:00', 3) } });
  });
  await page.route('**/api/events?*', (route) =>
    route.fulfill({
      json: {
        events: [makeEvent(specialId, '2026-12-07', '09:00', 5)],
        snapshot: 1,
        nextCursor: new URL(route.request().url()).searchParams.get('cursor') ? null : cursor,
      },
    }),
  );

  // Initial-open SidePanel binds EventLoadSentinel IntersectionObserver root to #side-panel.
  await page.goto('/month/2026-12/review');
  await expect(page.locator('#side-panel')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __observedRoots: Array<string | null> }).__observedRoots,
      ),
    )
    .toContain('side-panel');

  // Navigating into a special-char event ID and back restores focus without SyntaxError.
  const eventLink = page.locator('.event-row').first();
  await eventLink.click();
  await expect(page.locator('#panel-content h2')).toHaveText(`Activity ${specialId}`);
  await page.locator('#back').click();
  await expect(page.locator('.event-row').first()).toBeFocused();

  // Navigating to an unresolved event on mobile focuses #back even while loading (no <h2> yet).
  await page.evaluate(() => {
    history.pushState({ ritm: true }, '', '/day/2026-12-07/event/ev-slow');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.locator('#panel-content [role="status"]')).toBeVisible();
  await expect(page.locator('#back')).toBeFocused();
  slowEventGate.resolve();
});
