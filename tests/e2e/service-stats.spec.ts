import type { Page } from '@playwright/test';
import { appHref, INFO, STATS } from './support/origins.js';
import { deferred } from './support/api.js';
import { test, expect } from './support/origins.js';
import { statsRange } from '../../src/shared/stats.js';

test('tagged landing forwards only the campaign receipt to sign-up', async ({ page }) => {
  const views: unknown[] = [];
  await page.route('**/api/visit', async (route) => {
    views.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.goto(`${INFO}/?utm=insta&extra=ignore`);
  const cta = page.getByRole('link', { name: 'Try it out' }).first();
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
  await page.goto(`${STATS}/?lang=ru`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
  await expect(page.getByTestId('metrics').first()).toContainText('157');
  await expect(page.getByRole('heading', { name: 'Worker' })).toBeVisible();
  await expect(page.getByText('20,133', { exact: true })).toBeVisible();
  await expect(page.getByTestId('rank').filter({ hasText: 'search.example' })).toContainText('32%');
  await expect(page.locator('ol')).toContainText('61.5%');
  await expect(page.getByText('4 MiB')).toBeVisible();
  await expect(page.locator('table').first()).toContainText('17');
  await expect(page.locator('table').last()).toContainText('7.5%');
  await expect(page.locator('main')).not.toContainText(`${INFO}/?utm=`);
  await expect(page.locator('ol')).toContainText('$1.2300');
  await page.screenshot({
    path: `output/ui-review/stats-${info.project.name}.png`,
    fullPage: true,
  });
  const cloud = page.getByTestId('cloud-trend');
  const requests = cloud.getByRole('group', { name: 'Requests' }).getByRole('button').last();
  await expect(requests).toHaveAccessibleName('Dec 14 · 302 · 1.5%');
  await expect(cloud.getByTestId('scale')).toHaveText('100%50%0%');
  const full = await requests.locator('span').evaluate((bar) => bar.getBoundingClientRect().height);
  await cloud.getByRole('button', { name: 'Zoom to 0–10%' }).click();
  await expect(cloud.getByTestId('scale')).toHaveText('10%5%0%');
  await expect(requests).toHaveAccessibleName('Dec 14 · 302 · 1.5%');
  const zoomed = await requests
    .locator('span')
    .evaluate((bar) => bar.getBoundingClientRect().height);
  expect(zoomed / full).toBeCloseTo(10, 1);
  await cloud.getByRole('button', { name: 'Show 0–100%' }).click();
  await expect(cloud.getByTestId('scale')).toHaveText('100%50%0%');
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
  await expect(page.getByTestId('period')).toHaveAttribute('aria-busy', 'true');
  gate.resolve();
  await expect(page.locator('ol')).toContainText('$0.5500');
  await expect(week).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Cloudflare · Last 7 days' })).toBeVisible();
  await expect(page.getByTestId('chart').first().getByRole('button')).toHaveCount(7);
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByTestId('chart')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Cloudflare · Today' })).toBeVisible();
  const campaigns = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Campaign links' }) });
  await expect(campaigns).toContainText('No data yet');
  await expect(campaigns).not.toContainText(`${INFO}/?utm=`);
  failure = 'missing';
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Missing API token');
  failure = 'server';
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('report request failed');
  await expect(page.getByRole('alert')).not.toContainText('private error');
  allowed = false;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('table')).toHaveCount(0);
  await expect(page.locator('[role=status]')).toContainText('Daymerit account');
});

function switchTabs(page: Page) {
  return page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test('a fresh preview explains setup and offers sign-in after the tester links Telegram', async ({
  page,
}) => {
  let linked = false;
  await page.route('**/api/stats?*', (route) => route.fulfill({ status: linked ? 401 : 409 }));
  await page.goto(STATS);
  await expect(page.getByRole('link', { name: 'open the preview app' })).toHaveAttribute(
    'href',
    appHref,
  );
  await expect(page.getByRole('status')).toContainText('sign in with Telegram');
  linked = true;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Telegram' })).toBeVisible();
});

test('dashboard signs in independently and its cookie never signs the user into the calendar', async ({
  page,
  context,
  request,
}) => {
  for (const path of [
    '/stats',
    '/stats.html',
    '/stats.js',
    '/api/stats',
    '/api/stats/cloudflare',
  ]) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
  }
  await page.goto(STATS);
  await page.getByLabel('Email').fill('owner@daymerit.test');
  await page.getByLabel('Password').fill('Daymerit-preview-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === '__Host-daymerit_stats')).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
  });
  const calendar = await context.newPage();
  await calendar.goto('/');
  await expect(calendar.locator('#auth-email')).toBeVisible();
  await calendar.close();
  const logout = deferred();
  const started = deferred();
  await page.route('**/api/auth/logout', async (route) => {
    started.resolve();
    await logout.promise;
    await route.continue();
  });
  const reports: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/stats') {
      reports.push(req.url());
    }
  });
  await page.getByRole('button', { name: 'Sign out' }).click();
  await started.promise;
  await switchTabs(page);
  logout.resolve();
  await expect(page.getByLabel('Email')).toBeVisible();
  expect(reports).toEqual([]);
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('dashboard sign-in survives switching to a messenger and back', async ({ page }) => {
  await page.route('**/api/auth/request', (route) =>
    route.fulfill({ json: { botUrl: 'https://t.me/test?start=synthetic' } }),
  );
  let polls = 0;
  await page.route('**/api/auth/status', (route) => {
    polls++;
    if (polls === 1) {
      return route.abort('connectionreset');
    }
    return route.fulfill({ json: { status: 'pending' } });
  });
  await page.goto(STATS);
  const email = page.getByLabel('Email');
  await email.fill('owner@example.test');
  await switchTabs(page);
  await expect(email).toHaveValue('owner@example.test');
  await page.getByText('Continue with Telegram').click();
  await expect.poll(() => polls).toBeGreaterThan(0);
  await switchTabs(page);
  await expect(page.getByRole('link', { name: 'Open Telegram to approve sign-in' })).toBeVisible();
  await expect.poll(() => polls).toBeGreaterThan(1);
  await expect(page.getByText('Local D1', { exact: false })).toHaveCount(0);
  const closed = page.waitForResponse('**/api/auth/logout');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect((await closed).ok()).toBe(true);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Open Telegram to approve sign-in' })).toHaveCount(0);
});
