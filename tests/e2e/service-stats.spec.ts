import { signup } from './support/email-auth.js';
import { whatsappAuthUrl } from '../../src/shared/whatsapp-auth.js';
import type { Page } from '@playwright/test';
import { appHref, INFO, STATS } from './support/origins.js';
import { deferred, makeProfile, mockBaseRoutes } from './support/api.js';
import { test, expect } from './support/origins.js';
import { campaignMetric } from '../../src/shared/campaign.js';
import { statsRange } from '../../src/shared/stats.js';

test('tagged landing forwards only the campaign receipt to sign-up', async ({ page }) => {
  const views: unknown[] = [];
  const signals = new Set<string>();
  await page.route('**/api/visit', async (route) => {
    const data = campaignMetric.strict().parse(route.request().postDataJSON());
    if (data.steps) {
      expect(Object.keys(data).sort()).toEqual(['steps', 'tag', 'visit']);
      for (const step of data.steps) {
        signals.add(step);
      }
    } else {
      expect(data.landing).toBe(true);
      views.push({ tag: data.tag, visit: data.visit });
    }
    await route.fulfill({ status: 204 });
  });
  await page.goto(`${INFO}/?utm=insta&extra=ignore`);
  const cta = page.getByRole('link', { name: 'Try it out' }).first();
  await expect(cta).toHaveAttribute('href', '#signup');
  await expect(page.locator('[data-signup=email]')).toHaveAttribute('href', /utm=insta&visit=/);
  await cta.click();
  await page.locator('[data-signup=email]').click();
  await page.locator('#auth-email').fill('new@example.test');
  await page.locator('#registration-agreement').check();
  const submitted = page.waitForRequest('**/api/auth/register');
  await page.locator('#email-auth-submit').click();
  const registration = await submitted;
  expect(views).toHaveLength(1);
  await expect
    .poll(() => [...signals])
    .toEqual(expect.arrayContaining(['hero', 'click', 'openApp', 'auth', 'registerForm']));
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
                    {
                      tag: 'insta',
                      views: 120,
                      signups: 9,
                      steps: {
                        landing: 100,
                        engaged: 70,
                        visible10: 52,
                        scroll: 60,
                        depth25: 45,
                        depth50: 29,
                        depth75: 15,
                        depth90: 9,
                        click: 40,
                        hero: 20,
                        how: 10,
                        nav: 3,
                        demo: 9,
                        faq: 6,
                        signIn: 2,
                        bottom: 3,
                        openApp: 25,
                        auth: 23,
                        started: 16,
                        contacted: 12,
                        approved: 10,
                        agreement: 8,
                        whatsappClick: 10,
                        whatsappError: 1,
                        whatsapp: 9,
                        whatsappContact: 8,
                        whatsappApproval: 7,
                        telegram: 4,
                        registerForm: 5,
                        email: 3,
                        signup: 8,
                      },
                    },
                    {
                      tag: 'telegram',
                      views: 73,
                      signups: 5,
                      steps: { landing: 50, engaged: 10, scroll: 10 },
                    },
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
  await page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Landing engagement' }) })
    .screenshot({
      scale: 'css',
      path: `output/ui-review/campaign-engagement-${info.project.name}.png`,
    });
  const engagement = page.getByRole('combobox', { name: 'Campaign for engagement' });
  await expect(page.getByText('30 without', { exact: false })).toBeVisible();
  await expect(page.getByText('WhatsApp · 10 clicked · 9 started', { exact: false })).toBeVisible();
  await engagement.selectOption('telegram');
  await expect(page.getByText('40 without', { exact: false })).toBeVisible();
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
  await expect(engagement).toHaveCount(0);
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

test('landing batches scroll thresholds and control categories only for tagged visits', async ({
  page,
}) => {
  const events = new Set<string>();
  const calls: unknown[] = [];
  await page.route('**/api/visit', async (route) => {
    const body = campaignMetric.strict().parse(route.request().postDataJSON());
    calls.push(body);
    for (const step of body.steps ?? []) {
      events.add(step);
    }
    await route.fulfill({ status: 204 });
  });
  await page.goto(INFO);
  await page.getByRole('link', { name: 'How it works' }).click();
  await page.goto(`${INFO}/?lang=pt&utm=x_br_bananana_03`);
  await expect.poll(() => calls.length).toBe(1);
  await page.getByRole('link', { name: 'Como funciona' }).click();
  await page.locator('#faq summary').first().click();
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
  await expect
    .poll(() => [...events])
    .toEqual(
      expect.arrayContaining([
        'how',
        'click',
        'faq',
        'scroll',
        'depth25',
        'depth50',
        'depth75',
        'depth90',
      ]),
    );
  expect(JSON.stringify(calls)).not.toContain('Como funciona');
});

test('campaign signals reach both same-origin workers without cookies', async ({
  page,
  context,
}) => {
  for (const url of [INFO, 'http://127.0.0.1:8770']) {
    await context.addCookies([{ name: 'synthetic', value: 'omit', url }]);
  }
  const metric = (origin: string, step?: string) =>
    page.waitForResponse((response) => {
      if (response.url() !== `${origin}/api/visit`) {
        return false;
      }
      const data = campaignMetric.parse(response.request().postDataJSON());
      return step ? data.steps?.some((value) => value === step) === true : !!data.landing;
    });
  const visit = metric(INFO);
  await page.goto(`${INFO}/?utm=smoke`);
  expect((await visit).status()).toBe(204);
  const clicked = metric(INFO, 'how');
  await page.getByRole('link', { name: 'How it works' }).click();
  const result = await clicked;
  expect(result.status()).toBe(204);
  expect(await result.request().headerValue('cookie')).toBeNull();
  const app = metric('http://127.0.0.1:8770', 'auth');
  await page.getByRole('link', { name: 'Try it out' }).first().click();
  await page.locator('[data-signup=email]').click();
  const screen = await app;
  expect(screen.status()).toBe(204);
  expect(await screen.request().headerValue('cookie')).toBeNull();
});

test('campaign distinguishes a WhatsApp click from a sign-in setup failure', async ({ page }) => {
  const steps = new Set<string>();
  await page.route('**/api/visit', async (route) => {
    const body = campaignMetric.strict().parse(route.request().postDataJSON());
    for (const step of body.steps ?? []) {
      steps.add(step);
    }
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { whatsapp: true } }));
  await page.route('**/api/auth/whatsapp/request', (route) =>
    route.fulfill({ status: 503, json: { error: 'Unavailable' } }),
  );
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.clock.install();
  await page.goto(`${INFO}/?lang=pt&utm=smoke`);
  await page.clock.fastForward(11000);
  await expect.poll(() => steps.has('visible10')).toBe(true);
  await page.getByRole('link', { name: 'Experimentar' }).first().click();
  await page.locator('[data-signup=whatsapp]').click();
  await expect
    .poll(() => [...steps])
    .toEqual(expect.arrayContaining(['auth', 'whatsappClick', 'whatsappError']));
  expect(steps.has('whatsapp')).toBe(false);
});

for (const blocked of [false, true]) {
  test(`one landing click opens WhatsApp ${blocked ? 'in place' : 'in another tab'} and approval opens the calendar`, async ({
    page,
    context,
  }) => {
    const botUrl = whatsappAuthUrl('15550102030', 'a'.repeat(43), 'pt');
    const profile = makeProfile({ id: 'wa-approved', language: 'pt' });
    let approved = false;
    let starts = 0;
    await mockBaseRoutes(page, () => profile);
    await page.route('**/api/profile', (route) =>
      approved ? route.fallback() : route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
    );
    await page.route('**/api/auth/options', (route) => route.fulfill({ json: { whatsapp: true } }));
    await page.route('**/api/auth/whatsapp/request', (route) => {
      starts++;
      expect(route.request().postDataJSON()).not.toHaveProperty('termsAccepted');
      return route.fulfill({ json: { status: 'pending', botUrl } });
    });
    let sent = false;
    await page.route('**/api/auth/status', (route) => {
      approved = sent;
      return route.fulfill({ json: { status: sent ? 'approved' : 'pending' } });
    });
    await context.route('https://wa.me/**', (route) =>
      route.fulfill({ body: 'Mock chat', contentType: 'text/html' }),
    );
    if (blocked) {
      await page.goto('/');
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await page.addInitScript(() => {
        window.open = () => null;
      });
    }
    await page.goto(`${INFO}/?lang=pt`);
    const chat = blocked ? Promise.resolve(page) : page.waitForEvent('popup');
    await page.locator('[data-signup=whatsapp]').click();
    const whatsapp = await chat;
    await expect(whatsapp).toHaveURL(botUrl);
    expect(await whatsapp.evaluate(() => window.opener === null)).toBe(true);
    sent = true;
    if (blocked) {
      await page.goBack();
    } else {
      await whatsapp.close();
    }
    await expect(page.locator('#calendar-screen')).toBeVisible({ timeout: 9000 });
    expect(starts).toBe(1);
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('whatsappUntil');
  });
}

test('a landing WhatsApp choice keeps a manual link if both handoffs are blocked', async ({
  page,
}) => {
  const botUrl = whatsappAuthUrl('15550102030', 'a'.repeat(43), 'pt');
  let starts = 0;
  await page.route('**/api/auth/options', (route) =>
    route.fulfill({ json: { whatsapp: true, telegram: true } }),
  );
  await page.route('**/api/auth/whatsapp/request', (route) => {
    starts++;
    return route.fulfill({ json: { status: 'pending', botUrl } });
  });
  await page.route('**/api/auth/status', (route) => route.fulfill({ json: { status: 'pending' } }));
  await page.addInitScript(() => {
    window.open = () => null;
    const replace = history.replaceState.bind(history);
    history.replaceState = (state: unknown, title, url) => {
      if (state && typeof state === 'object' && 'whatsappUntil' in state) {
        throw new DOMException('Unavailable');
      }
      replace(state, title, url);
    };
  });
  await page.goto(`${INFO}/?lang=pt`);
  await page.locator('[data-signup=whatsapp]').click();
  await expect(page.locator('#auth-heading')).toHaveText('WhatsApp');
  await expect(page.locator('#telegram-login')).toHaveAttribute('href', botUrl);
  await expect(page.locator('#registration-agreement')).not.toBeVisible();
  expect(page.url()).not.toContain('signup');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(page.locator('#auth-email')).toBeVisible();
  await expect(page.locator('#whatsapp-start')).toBeFocused();
  const telegramUrl = 'https://t.me/DaymeritDemoBot?start=demo';
  await page.route('**/api/auth/request', (route) =>
    route.fulfill({ json: { status: 'pending', botUrl: telegramUrl } }),
  );
  await page.locator('#telegram-start').click();
  await expect(page.locator('#telegram-login')).toHaveAttribute('href', telegramUrl);
  await expect(page.locator('#telegram-login')).toHaveText(/Telegram/);
  await expect(page.locator('#auth-heading')).not.toHaveText('WhatsApp');
  await page.reload();
  await expect(page.locator('#auth-email')).toBeVisible();
  expect(starts).toBe(1);
});

test('the warm app offers other options when the landing messenger is unavailable', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  await page.goto(`${INFO}/?lang=en`);
  await page.locator('[data-signup=whatsapp]').click();
  await expect(page.locator('#connection-message')).toHaveText('WhatsApp is not configured.');
  await expect(page.locator('#telegram-start')).toBeEnabled();
  await expect(page.locator('#auth-email')).toBeEditable();
  await expect(page).not.toHaveURL(/signup/);
});

test('landing links respect an existing session without starting a second sign-in', async ({
  page,
  request,
}) => {
  await signup(page, request);
  let starts = 0;
  await page.route('**/api/auth/whatsapp/request', (route) => {
    starts++;
    return route.abort();
  });
  await page.goto(INFO);
  await page.locator('[data-signup=whatsapp]').click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page).not.toHaveURL(/signup/);
  expect(starts).toBe(0);
});

test('a copied method fragment cannot initiate messenger sign-in', async ({ page }) => {
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { whatsapp: true } }));
  let starts = 0;
  await page.route('**/api/auth/whatsapp/request', (route) => {
    starts++;
    return route.abort();
  });
  await page.goto('/#signup=whatsapp');
  await expect(page.locator('#whatsapp-start')).toBeVisible();
  await expect(page.locator('#auth-email')).toHaveCount(0);
  await expect(page).not.toHaveURL(/signup/);
  expect(starts).toBe(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('#auth-email')).toBeVisible();
  expect(starts).toBe(0);
});

test('private referrers require a WhatsApp click and new users see terms only after chat', async ({
  page,
  context,
}) => {
  const botUrl = whatsappAuthUrl('15550102030', 'a'.repeat(43), 'pt');
  let starts = 0;
  let sent = false;
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route('**/api/auth/options', (route) =>
    route.fulfill({ json: { whatsapp: true, agreementId: sent ? 'synthetic' : undefined } }),
  );
  await page.route('**/api/auth/whatsapp/request', (route) => {
    starts++;
    return route.fulfill({ json: { status: 'pending', botUrl } });
  });
  await page.route('**/api/auth/status', (route) =>
    route.fulfill({ json: { status: sent ? 'agreement' : 'pending' } }),
  );
  await context.route('https://wa.me/**', (route) =>
    route.fulfill({ body: 'Mock chat', contentType: 'text/html' }),
  );
  await page.goto(`${INFO}/?lang=pt`);
  const link = page.locator('[data-signup=whatsapp]');
  await link.evaluate((element) => element.setAttribute('referrerpolicy', 'no-referrer'));
  await link.click();
  await expect(page.locator('#whatsapp-start')).toBeFocused();
  expect(starts).toBe(0);
  await expect(page.locator('#auth-email, #telegram-agreement')).toHaveCount(0);
  await page.locator('#whatsapp-start').press('Enter');
  await expect(page).toHaveURL(botUrl);
  await page.goBack();
  await expect(page.locator('#auth-heading')).toHaveText('WhatsApp');
  await expect(page.locator('#auth-email, #telegram-agreement')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('dm_auth_');
  sent = true;
  await expect(page.locator('#telegram-agreement')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#telegram-agreement')).not.toBeChecked();
  expect(starts).toBe(1);
});

test('a declined WhatsApp return stops polling and never restarts sign-in on reload', async ({
  page,
  context,
}) => {
  const botUrl = whatsappAuthUrl('15550102030', 'a'.repeat(43), 'en');
  let starts = 0;
  let polls = 0;
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { whatsapp: true } }));
  await page.route('**/api/auth/whatsapp/request', (route) => {
    starts++;
    return route.fulfill({ json: { status: 'pending', botUrl } });
  });
  await page.route('**/api/auth/status', (route) => {
    polls++;
    return route.fulfill({ json: { status: 'denied' } });
  });
  await context.route('https://wa.me/**', (route) =>
    route.fulfill({ body: 'Mock chat', contentType: 'text/html' }),
  );
  await page.goto(`${INFO}/?lang=en`);
  await page.locator('[data-signup=whatsapp]').click();
  await expect(page).toHaveURL(botUrl);
  await page.goBack();
  await expect(page.locator('#connection-message')).toHaveText('Sign-in was declined in WhatsApp.');
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('whatsappUntil');
  const previous = polls;
  await page.reload();
  await expect(page.locator('#auth-email')).toBeEditable();
  expect(polls).toBe(previous);
  expect(starts).toBe(1);
});

for (const action of ['Cancel', 'Back', 'manual open', 'context menu']) {
  test(`a fast WhatsApp response during page load respects ${action}`, async ({
    page,
    context,
  }) => {
    const gate = deferred();
    const botUrl = whatsappAuthUrl('15550102030', 'a'.repeat(43), 'pt');
    let opens = 0;
    await page.addInitScript(() => {
      window.open = () => null;
      if (location.hash === '#signup=whatsapp') {
        document.addEventListener('DOMContentLoaded', () => {
          const image = new Image();
          image.hidden = true;
          image.src = '/slow-image.png';
          document.body.append(image);
        });
      }
    });
    await page.route('**/slow-image.png', async (route) => {
      await gate.promise;
      await route.fulfill({ status: 204 });
    });
    await page.route('**/api/auth/options', (route) => route.fulfill({ json: { whatsapp: true } }));
    await page.route('**/api/auth/whatsapp/request', (route) =>
      route.fulfill({ json: { status: 'pending', botUrl } }),
    );
    await page.route('**/api/auth/status', (route) =>
      route.fulfill({ json: { status: 'pending' } }),
    );
    await context.route('https://wa.me/**', (route) => {
      opens++;
      return route.fulfill({ body: 'Mock chat', contentType: 'text/html' });
    });
    await page.goto(`${INFO}/?lang=pt`);
    await page.locator('[data-signup=whatsapp]').click({ noWaitAfter: true });
    try {
      await expect(page.locator('#telegram-login')).toHaveAttribute('href', botUrl);
      expect(await page.evaluate(() => document.readyState)).toBe('interactive');
      if (action === 'manual open') {
        const popup = page.waitForEvent('popup');
        await page.locator('#telegram-login').click();
        const chat = await popup;
        await expect(chat).toHaveURL(botUrl);
        await chat.close();
      } else if (action === 'context menu') {
        await page.locator('#telegram-login').click({ button: 'right' });
        await page.keyboard.press('Escape');
      } else if (action === 'Cancel') {
        await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
        await expect(page.locator('#auth-email')).toBeEditable();
      }
    } finally {
      gate.resolve();
    }
    if (action === 'manual open' || action === 'Cancel') {
      await page.waitForLoadState('load');
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
      if (action === 'Cancel') {
        await expect(page.locator('#whatsapp-start')).toBeFocused();
        expect(opens).toBe(0);
      } else {
        await expect(page.locator('#telegram-login')).toHaveAttribute('href', botUrl);
        expect(opens).toBe(1);
      }
    } else {
      await expect(page).toHaveURL(botUrl);
      await page.goBack();
      await expect(page.locator('#connection-message')).toHaveText(
        'Aguardando confirmação pelo WhatsApp…',
      );
      expect(opens).toBe(1);
    }
  });
}
