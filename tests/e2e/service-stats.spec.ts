import { deferred } from './support/api.js';
import { test, expect } from '@playwright/test';
import { statsRange } from '../../src/shared/stats.js';

test('tagged landing forwards only the campaign receipt to sign-up', async ({ page }) => {
  const views: unknown[] = [];
  await page.route('**/api/visit', async (route) => {
    views.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.goto('/landing?utm=insta&extra=ignore');
  const cta = page.locator('a.cta').first();
  await expect(cta).toHaveAttribute('href', /utm=insta&visit=/);
  await cta.click();
  await page.locator('#auth-mode').click();
  await page.locator('#auth-email').fill('new@example.test');
  await page.locator('#registration-agreement').check();
  const submitted = page.waitForRequest('**/api/auth/register');
  await page.locator('#email-auth-submit').click();
  const registration = await submitted;
  expect(views).toHaveLength(1);
  expect(registration.postDataJSON()).toMatchObject({ campaign: views[0] });
  expect(page.url()).not.toContain('extra=');
  expect(page.url()).not.toContain('visit=');
  expect(page.url()).not.toContain('utm=');
});

test('service stats shows daily breakdowns, conversion and anonymous prices, then clears on refresh', async ({
  page,
}, info) => {
  let allowed = true;
  let failure: 'missing' | 'server' | undefined;
  const gate = deferred();
  const today = '2026-12-14';
  const days = statsRange(today).map((day, i) => ({ day, active: ((i * 17) % 37) + 9 }));
  await page.route('**/api/stats/cloudflare?*', (route) => {
    if (failure === 'server') {
      return route.fulfill({ status: 502, body: 'private error' });
    }
    if (failure === 'missing') {
      return route.fulfill({
        json: { configured: false, worker: null, database: null },
      });
    }
    return route.fulfill({
      json: {
        configured: true,
        worker: { requests: 20133, errors: 3, daily: [{ day: today, requests: 302, errors: 0 }] },
        database: {
          peakBytes: 4194304,
          rowsRead: 73082,
          rowsWritten: 543,
          readQueries: 622,
          writeQueries: 142,
        },
      },
    });
  });
  await page.route('**/api/stats?*', async (route) => {
    const period = new URL(route.request().url()).searchParams.get('days');
    if (period === '7') {
      await gate.promise;
    }
    return allowed
      ? route.fulfill({
          json: {
            today,
            period,
            active: 91,
            totals: [
              { channel: 'web', active: 59, readers: 59, creators: 11, additions: 21 },
              { channel: 'telegram', active: 38, readers: 22, creators: 28, additions: 117 },
              { channel: 'mcp', active: 15, readers: 11, creators: 7, additions: 43 },
              { channel: 'shortcuts', active: 9, readers: 3, creators: 8, additions: 27 },
            ],
            accounts: 157,
            services: 5,
            days,
            referrers: { total: 100, sources: [{ name: 'search.example', count: 32 }] },
            totalUsd: 2,
            topUsd: [period === '30' ? 1.23 : 0.55, 0.07, 0.000327],
            campaigns:
              period === '1'
                ? []
                : [
                    { tag: 'insta', views: 120, signups: 9 },
                    { tag: 'telegram', views: 73, signups: 5 },
                  ],
            breakdown: [
              { day: today, channel: 'web', active: 7, readers: 7, creators: 2, additions: 3 },
              { day: today, channel: 'mcp', active: 3, readers: 2, creators: 2, additions: 5 },
              {
                day: today,
                channel: 'shortcuts',
                active: 1,
                readers: 0,
                creators: 1,
                additions: 1,
              },
              {
                day: today,
                channel: 'telegram',
                readers: 13,
                active: 16,
                creators: 8,
                additions: 17,
              },
            ],
          },
        })
      : route.fulfill({ status: 401, json: {} });
  });
  await page.goto('/stats?lang=ru');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.locator('.metrics').first()).toContainText('157');
  await expect(page.getByRole('heading', { name: 'Worker' })).toBeVisible();
  await expect(page.getByText('20,133', { exact: true })).toBeVisible();
  await expect(page.locator('.rank').filter({ hasText: 'search.example' })).toContainText('32%');
  await expect(page.locator('ol')).toContainText('61.5%');
  await expect(page.getByText('4 MiB')).toBeVisible();
  await expect(page.locator('table').first()).toContainText('17');
  await expect(page.locator('table').last()).toContainText('7.5%');
  await expect(page.locator('main')).not.toContainText('/landing?utm=');
  await expect(page.locator('ol')).toContainText('$1.2300');
  await page.screenshot({
    path: `output/ui-review/stats-${info.project.name}.png`,
    fullPage: true,
  });
  const cloud = page.locator('.cloud-trend');
  const requests = cloud.getByRole('group', { name: 'Requests' }).getByRole('button').last();
  await expect(requests).toHaveAccessibleName('Dec 14 · 302 · 1.5%');
  await expect(cloud.locator('.scale')).toHaveText('100%50%0%');
  const full = await requests.locator('span').evaluate((bar) => bar.getBoundingClientRect().height);
  await cloud.getByRole('button', { name: 'Zoom to 0–10%' }).click();
  await expect(cloud.locator('.scale')).toHaveText('10%5%0%');
  await expect(requests).toHaveAccessibleName('Dec 14 · 302 · 1.5%');
  const zoomed = await requests
    .locator('span')
    .evaluate((bar) => bar.getBoundingClientRect().height);
  expect(zoomed / full).toBeCloseTo(10, 1);
  await cloud.getByRole('button', { name: 'Show 0–100%' }).click();
  await expect(cloud.locator('.scale')).toHaveText('100%50%0%');
  await page.getByRole('button', { name: 'Events added' }).click();
  const events = page.getByRole('group', { name: 'Events added' });
  await expect(events.getByRole('button').last()).toHaveAccessibleName('Dec 14 · 26 · 12.5%');
  await events.getByRole('button').last().press('ArrowLeft');
  await expect(events.getByRole('button').nth(28)).toBeFocused();
  await events.getByRole('button').first().press('Enter');
  await page.getByRole('button', { name: 'Errors', exact: true }).click();
  const errors = page.getByRole('group', { name: 'Errors', exact: true }).getByRole('button');
  await expect(errors.last()).toHaveAccessibleName('Dec 14 · 0 · 0%');
  await expect(errors.first()).toHaveAccessibleName(/No data/);
  await expect(page.locator('table').first()).not.toContainText('17');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const week = page.getByRole('button', { name: 'Last 7 days' });
  await week.click();
  await expect(week).toBeFocused();
  await expect(page.locator('ol')).toContainText('$1.2300');
  await expect(page.locator('.period')).toHaveAttribute('aria-busy', 'true');
  gate.resolve();
  await expect(page.locator('ol')).toContainText('$0.5500');
  await expect(week).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Cloudflare · Last 7 days' })).toBeVisible();
  await expect(page.locator('.chart').first().getByRole('button')).toHaveCount(7);
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.locator('.chart')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Cloudflare · Today' })).toBeVisible();
  const campaigns = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Campaign links' }) });
  await expect(campaigns).toContainText('No data yet');
  await expect(campaigns).not.toContainText('/landing?utm=');
  failure = 'missing';
  await page.locator('header button').click();
  await expect(page.getByRole('alert')).toContainText('Missing API token');
  failure = 'server';
  await page.locator('header button').click();
  await expect(page.getByRole('alert')).toContainText('report request failed');
  await expect(page.getByRole('alert')).not.toContainText('private error');
  allowed = false;
  await page.locator('header button').click();
  await expect(page.locator('table')).toHaveCount(0);
  await expect(page.locator('[role=status]')).toContainText('Daymerit account');
});
