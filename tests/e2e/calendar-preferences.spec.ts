import { test, expect } from '@playwright/test';
import { makeProfile, mockBaseRoutes, makeEvent } from './support/api.js';
import { calendarFormatSchema } from '../../src/shared/calendar-format.js';
import { timeZoneSchema } from '../../src/shared/time-zone.js';
import { z } from 'zod';

test.use({ locale: 'en-US', timezoneId: 'America/New_York' });

test('calendar uses browser defaults once and applies account settings across midnight and week boundaries', async ({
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
  await expect(page.locator('[data-week="2026-12-13"]')).toBeVisible();
  expect(updates).toEqual([
    {
      timeZone: 'America/New_York',
      initializeCalendar: true,
      calendarFormat: { date: 'mdy', time: '12h', weekStart: 'sunday' },
    },
  ]);
  await current.click();
  await expect(page.locator('time').filter({ hasText: '6:30 PM' }).first()).toBeVisible();
  await page.goto('/settings?month=2026-12');
  const panel = page.locator('#calendar-settings');
  await expect(panel.locator('summary')).toBeVisible();
  if (isMobile) {
    await panel.locator('summary').tap();
  } else {
    await panel.locator('summary').press('Enter');
  }
  const zone = page.locator('#calendar-zone');
  await expect(zone).toContainText('America/New York');
  await zone.click();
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
  await expect(zone).toContainText('Europe/Lisbon');
  await expect(zone).toBeFocused();
  await page.locator('#calendar-weekStart button[value="monday"]').click();
  const date = page.locator('#calendar-date');
  await date.press('Enter');
  await expect(page.locator('#calendar-date-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(date).toBeFocused();
  await date.press('Enter');
  await page.locator('#calendar-date-picker button[value="dmy"]').click();
  await page.locator('#calendar-time button[value="24h"]').click();
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await panel.locator('button[type=submit]').click();
  await expect(panel.locator('summary')).toContainText('Lisbon');
  await expect(panel.locator('summary')).toBeFocused();
  await page.locator('#settings-close').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  await expect(page).not.toHaveURL(/\/settings/);
  await expect(current).toHaveAttribute('data-date', '2026-12-15');
  await expect(current).toHaveAttribute('aria-label', /15 December/);
  await expect(page.locator('[data-week="2026-12-14"]')).toBeVisible();
  await page.reload();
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
    await page.locator('#calendar-settings summary').click();
    await page.getByRole('button', { name: 'Use browser settings' }).click();
    const zone = page.locator('#calendar-zone');
    await expect(zone).toContainText('Europe/Kyiv');
    await zone.click();
    await expect(page.getByRole('button', { name: 'Europe/Kyiv', pressed: true })).toBeVisible();
  });
});
