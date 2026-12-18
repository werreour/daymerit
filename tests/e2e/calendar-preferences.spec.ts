import { test, expect } from '@playwright/test';
import { makeProfile, mockBaseRoutes, makeEvent } from './support/api.js';
import { calendarFormatSchema } from '../../src/shared/calendar-format.js';
import { timeZoneSchema } from '../../src/shared/time-zone.js';
import { z } from 'zod';

test.use({ locale: 'en-US', timezoneId: 'America/New_York' });

test('US calendar starts on Monday and keeps an explicit Sunday start after reload', async ({
  page,
  isMobile,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-15T01:00Z'));
  const profile = makeProfile({ id: 'user-1', calendar_format: null, time_zone: null });
  const updates: unknown[] = [];
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      const data = z
        .object({
          calendarFormat: calendarFormatSchema,
          timeZone: timeZoneSchema,
          initializeCalendar: z.boolean().optional(),
        })
        .parse(route.request().postDataJSON());
      updates.push(data);
      profile.calendar_format = data.calendarFormat;
      profile.time_zone = data.timeZone;
      await route.fulfill({ json: profile });
    },
  });
  await page.route('**/api/events**', (route) =>
    route.fulfill({
      json: {
        events: [makeEvent('walk', '2026-12-14', '18:30', 4)],
        snapshot: 1,
        nextCursor: null,
      },
    }),
  );
  await page.goto('/?month=2026-12');
  const current = page.locator('#dates [aria-current=date]');
  await expect(current).toHaveAttribute('data-date', '2026-12-14');
  await expect(current).toHaveAttribute('aria-label', /December 14/);
  await expect(page.locator('[data-week="2026-12-14"]')).toBeVisible();
  expect(updates).toEqual([
    {
      timeZone: 'America/New_York',
      initializeCalendar: true,
      calendarFormat: { date: 'mdy', time: '12h', weekStart: 'monday' },
    },
  ]);
  await current.click();
  await expect(page.locator('time').filter({ hasText: '6:30 PM' }).first()).toBeVisible();
  await page.goto('/settings?month=2026-12');
  const panel = page.locator('#calendar-settings');
  await expect(page.locator('#calendar-toggle')).toBeVisible();
  if (isMobile) {
    await page.locator('#calendar-toggle').tap();
  } else {
    await page.locator('#calendar-toggle').press('Enter');
  }
  const zone = page.locator('#calendar-zone');
  await expect(zone).toContainText('New York');
  // The card's side padding is part of the row's pointer and touch target.
  const fields = panel.locator('fieldset');
  if (isMobile) {
    await fields.tap({ position: { x: 5, y: 28 } });
  } else {
    await fields.click({ position: { x: 5, y: 28 } });
  }
  const search = page.getByRole('searchbox', { name: 'Search time zones' });
  await expect(page.locator('#calendar-zone-picker')).toHaveAttribute('data-sheet-open', 'true');
  const height = await page.locator('#calendar-zone-picker').evaluate((el) => el.clientHeight);
  await search.fill('nowherehere');
  await expect(page.getByText('No matching time zones')).toBeVisible();
  await expect
    .poll(() => page.locator('#calendar-zone-picker').evaluate((el) => el.clientHeight))
    .toBe(height);
  await search.fill('São Paulo');
  await expect(page.getByRole('button', { name: 'America/Sao Paulo' })).toBeVisible();
  await search.fill('Kyiv');
  await expect(page.getByRole('button', { name: 'Europe/Kyiv' })).toBeVisible();
  await search.fill('Lisbon');
  await search.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Europe/Lisbon' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(zone).toContainText('Lisbon');
  await expect(zone).toBeFocused();
  await page.locator('#calendar-weekStart').click();
  await page.locator('#calendar-weekStart-picker button[value="sunday"]').click();
  await expect(page.locator('#calendar-weekStart')).toBeFocused();
  const date = page.locator('#calendar-date');
  await date.press('Enter');
  await expect(page.locator('#calendar-date-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(date).toBeFocused();
  await date.press('Enter');
  await page.locator('#calendar-date-picker button[value="dmy"]').click();
  await page.locator('#calendar-time').click();
  await page.locator('#calendar-time-picker button[value="24h"]').click();
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.locator('button[type=submit]').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#calendar-toggle')).toBeFocused();
  await page.locator('#calendar-toggle').press('Enter');
  await expect(zone).toBeEnabled();
  await expect(zone).toContainText('Lisbon');
  await expect(panel.locator('#calendar-time')).toContainText('18:30');
  await page.locator('#settings-close').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  await expect(page).not.toHaveURL(/\/settings/);
  await expect(current).toHaveAttribute('data-date', '2026-12-15');
  await expect(current).toHaveAttribute('aria-label', /15 December/);
  await expect(page.locator('[data-week="2026-12-13"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-week="2026-12-13"]')).toBeVisible();
  await expect(current).toHaveAttribute('data-date', '2026-12-15');
  await page.locator('[data-date="2026-12-14"]').click();
  await expect(page.locator('time').filter({ hasText: '18:30' }).first()).toBeVisible();
  expect(updates).toHaveLength(2);
});

test.describe('time zone aliases', () => {
  test.use({ timezoneId: 'Europe/Kyiv' });
  test('resetting to a browser alias keeps a single selected time zone', async ({ page }) => {
    const local = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    const profile = makeProfile({
      id: 'alias',
      time_zone: local === 'Europe/Kyiv' ? 'Europe/Kiev' : 'Europe/Kyiv',
      calendar_format: { date: 'dmy', time: '24h', weekStart: 'monday' },
    });
    await mockBaseRoutes(page, () => profile);
    await page.goto('/settings');
    await page.locator('#calendar-toggle').click();
    await page.getByRole('button', { name: 'Use browser settings' }).click();
    const zone = page.locator('#calendar-zone');
    await expect(zone).toContainText('Kyiv');
    await zone.click();
    await expect(page.getByRole('button', { name: 'Europe/Kyiv', pressed: true })).toBeVisible();
  });
});

test('calendar describes the available settings before opening and previews a reversible browser reset', async ({
  page,
}) => {
  const profile = makeProfile({
    id: 'preview',
    time_zone: 'Europe/Lisbon',
    calendar_format: { date: 'dmy', time: '24h', weekStart: 'monday' },
  });
  const updates: string[] = [];
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      updates.push(route.request().method());
      await route.fulfill({ json: profile });
    },
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/settings');
  const panel = page.locator('#calendar-settings');
  const toggle = page.locator('#calendar-toggle');
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
  await expect(toggle).toContainText('Date and time formats');
  await expect(toggle).toContainText('Time zone and first day of the week');
  await expect(panel).toBeHidden();
  await toggle.press('Enter');
  const preset = panel.getByRole('button', { name: /Use browser settings/ });
  await expect(preset).toContainText('New York · December 31 · 6:30 PM · Week starts on Sunday');
  await preset.click();
  await expect(panel.locator('#calendar-zone')).toContainText('New York');
  await expect(panel.locator('#calendar-weekStart')).toContainText('Sunday');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.locator('#calendar-zone')).toContainText('Lisbon');
  await expect(panel.locator('#calendar-weekStart')).toContainText('Monday');
  await expect(panel.getByRole('button', { name: 'Save' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(panel).toBeHidden();
  expect(updates).toHaveLength(0);
});

test('closing a time zone picker keeps the Settings backdrop steady throughout the exit', async ({
  page,
}) => {
  const profile = makeProfile({
    id: 'picker',
    time_zone: 'Europe/Guernsey',
    calendar_format: { date: 'mdy', time: '12h', weekStart: 'sunday' },
  });
  await mockBaseRoutes(page, () => profile);
  await page.goto('/settings');
  await page.locator('#calendar-toggle').click();
  const zone = page.locator('#calendar-zone');
  await zone.click();
  const city = page.getByRole('button', { name: 'Europe/Chisinau' });
  await expect(city).toBeVisible();
  const samples = await city.evaluate(async (button) => {
    const sheet = document.querySelector('#settings-dialog');
    const picker = document.querySelector('#calendar-zone-picker');
    const backdrop = sheet?.previousElementSibling;
    const overlay = picker?.previousElementSibling;
    if (!(button instanceof HTMLButtonElement) || !sheet || !picker || !backdrop || !overlay) {
      throw new Error('Missing modal layers');
    }
    await Promise.all(
      [sheet, picker, backdrop, overlay].flatMap((el) =>
        el.getAnimations().map((anim) => anim.finished),
      ),
    );
    const values = [];
    button.click();
    for (let i = 0; i < 50 && picker.isConnected; i += 1) {
      await new Promise(requestAnimationFrame);
      values.push(Number(getComputedStyle(backdrop).opacity));
    }
    return values;
  });
  expect(Math.min(...samples)).toBe(1);
  await expect(zone).toContainText('Chisinau');
  await expect(page.locator('#calendar-zone-picker')).toHaveCount(0);
});

for (const [setting, exit] of [
  ['calendar', 'Back'],
  ['target', 'Back'],
  ['target', 'Close'],
  ['target', 'Reopen'],
] as const) {
  test(`${exit} during a ${setting} save preserves the result or shows the error`, async ({
    page,
  }) => {
    const profile = makeProfile({
      id: 'save',
      time_zone: 'Europe/Lisbon',
      calendar_format: { date: 'mdy', time: '12h', weekStart: 'sunday' },
    });
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = page.waitForRequest(
      (r) => r.method() === 'PATCH' && r.url().endsWith('/api/profile'),
    );
    await mockBaseRoutes(page, () => profile, {
      onPatchProfile: async (route) => {
        await pending;
        if (setting !== 'calendar') {
          await route.fulfill({ status: 500, json: { error: 'Could not save.' } });
          return;
        }
        profile.calendar_format = z
          .object({ calendarFormat: calendarFormatSchema })
          .parse(route.request().postDataJSON()).calendarFormat;
        await route.fulfill({ json: profile });
      },
    });
    await page.goto('/settings');
    await page.locator(`#${setting}-toggle`).click();
    if (setting === 'calendar') {
      await page.locator('#calendar-weekStart').click();
      await page.locator('#calendar-weekStart-picker button[value="monday"]').click();
      await page.locator('#calendar-settings button[type=submit]').click();
    } else {
      await page.locator('#target-points').fill('32');
      await page.getByRole('button', { name: 'Save target' }).click();
    }
    await started;
    if (exit !== 'Back') {
      await page.locator('#settings-close').click();
      await expect(page.locator('#settings-dialog')).toBeHidden();
      if (exit === 'Reopen') {
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await page.locator('#target-toggle').click();
        await expect(page.locator('#target-points')).toBeDisabled();
      }
    } else {
      await page.locator('#settings-back').click();
      await expect(page.locator('#calendar-toggle')).toBeVisible();
    }
    if (setting === 'calendar') {
      await page.locator('#calendar-toggle').click();
      await expect(page.locator('#calendar-time')).toBeDisabled();
    }
    const response = page.waitForResponse(
      (r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/profile'),
    );
    release();
    await response;
    if (setting === 'calendar') {
      await expect(page.locator('#calendar-time')).toBeEnabled();
      await expect(page.locator('#calendar-weekStart')).toContainText('Monday');
    } else if (exit === 'Close') {
      await expect(page.locator('#sync-message')).toBeVisible();
      await page.locator('#dismiss-save-error').click();
      await expect(page.locator('#sync-message')).toBeHidden();
    } else {
      await expect(page.locator('#settings-error')).toBeVisible();
    }
  });
}

test('saving browser defaults after a failed initialization reloads Sunday totals', async ({
  page,
}) => {
  const profile = makeProfile({
    id: 'failed-calendar-init',
    time_zone: 'America/New_York',
    calendar_format: null,
  });
  const starts: (string | null)[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/calendar') {
      starts.push(url.searchParams.get('weekStart'));
    }
  });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      const body = z
        .object({
          initializeCalendar: z.boolean().optional(),
          calendarFormat: calendarFormatSchema,
        })
        .parse(route.request().postDataJSON());
      if (body.initializeCalendar) {
        await route.fulfill({ status: 500, json: { error: 'Could not save.' } });
        return;
      }
      profile.calendar_format = body.calendarFormat;
      await route.fulfill({ json: profile });
    },
  });
  await page.goto('/settings?month=2026-03');
  await page.locator('#calendar-toggle').click();
  expect(starts).toContain('monday');
  const weekStart = page.locator('#calendar-weekStart');
  await expect(weekStart).toContainText('Monday');
  await page.getByRole('button', { name: /Use browser settings/ }).click();
  await expect(weekStart).toContainText('Sunday');
  await page.locator('#calendar-settings').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => starts).toContain('sunday');
});
