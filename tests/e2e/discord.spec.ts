import { test, expect } from '@playwright/test';
import { makeProfile, mockBaseRoutes } from './support/api.js';

const challenge = 'a'.repeat(43);
const consentUrl = (baseURL: string | undefined) =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({
    client_id: '123456789012345678',
    scope: 'identify applications.commands',
    state: 's'.repeat(43),
    response_type: 'code',
    code_challenge: 'c'.repeat(43),
    code_challenge_method: 'S256',
    integration_type: '1',
    prompt: 'consent',
    redirect_uri: new URL('/api/auth/discord/callback', baseURL).href,
  }).toString()}`;
test.beforeEach(async ({ context }) => {
  await context.route('https://discord.com/**', (r) => r.fulfill({ body: 'Mock Discord consent' }));
});
function pending(botUrl: string) {
  return { status: 'pending', challenge, expiresAt: Date.now() + 60000, botUrl };
}

test('Discord sign-in works without Telegram and opens OAuth without showing a code and recovers on denial', async ({
  page,
  baseURL,
}) => {
  const botUrl = consentUrl(baseURL);
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) =>
    route.fulfill({ json: { telegram: false, discord: true } }),
  );
  await page.route('**/api/auth/discord/request', (route) =>
    route.fulfill({ json: pending(botUrl) }),
  );
  await page.route('**/api/auth/status', (route) => route.fulfill({ json: { status: 'denied' } }));
  await page.setViewportSize({ width: 360, height: 720 });
  const destination = '/connections/messengers?lang=en#setup';
  await page.goto(destination);
  await expect(page.locator('#telegram-start')).toBeHidden();
  const consent = page.waitForEvent('popup');
  await page.locator('#discord-start').click();
  const popup = await consent;
  await expect(popup).toHaveURL(botUrl);
  await popup.close();
  await expect(page).toHaveURL(new URL(destination, baseURL).href);
  await expect(page.locator('input[readonly]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('link', { name: 'Open Discord' })).toHaveAttribute('href', botUrl);
  await expect(page.locator('#connection-message')).toHaveText(
    'Couldn’t complete Discord authorization. Please try again.',
    {
      timeout: 6000,
    },
  );
  await expect(page.getByLabel(/choose \/auth/)).toHaveCount(0);
  await expect(page.locator('#discord-start')).toBeVisible();
  await expect(page).toHaveURL(new URL(destination, baseURL).href);
  await page.route('**/api/auth/discord/request', (route) =>
    route.fulfill({ status: 503, json: { error: 'Unavailable' } }),
  );
  await page.locator('#discord-start').click();
  await expect(page.locator('#connection-message')).toHaveText(
    'Could not prepare sign-in. Please try again.',
  );
  await expect(page).toHaveURL(new URL(destination, baseURL).href);
});

for (const path of ['/connections', '/connections/messengers', '/day/2026-12-18/review']) {
  test(`Discord sign-in from ${path} returns to the calendar`, async ({ page, baseURL }) => {
    const profile = makeProfile({
      id: 'discord-sign-in',
      discord: { implemented: true, linked: true, botId: '123456789012345678' },
    });
    let approved = false;
    await mockBaseRoutes(page, () => profile);
    await page.route('**/api/profile', (route) =>
      approved
        ? route.fulfill({ json: profile })
        : route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
    );
    await page.route('**/api/auth/options', (route) =>
      route.fulfill({ json: { telegram: false, discord: true } }),
    );
    await page.route('**/api/auth/discord/request', (route) =>
      route.fulfill({ json: pending(consentUrl(baseURL)) }),
    );
    await page.route('**/api/auth/status', (route) => {
      approved = true;
      return route.fulfill({ json: { status: 'approved' } });
    });
    await page.goto(path);
    await page.locator('#discord-start').click();
    if (path.startsWith('/day/')) {
      await expect(page.locator('#panel-content')).toBeVisible({ timeout: 8000 });
      await expect(page).toHaveURL(new URL(path, baseURL).href);
      return;
    }
    await expect(page).toHaveURL(new URL('/', baseURL).href, { timeout: 8000 });
    await expect(page.locator('#connections-trigger')).toBeVisible();
    await expect(page.locator('#connections-dialog')).toBeHidden();
    await page.goto(path);
    await expect(
      page.locator(path === '/connections' ? '#connections-dialog' : '#messengers-settings'),
    ).toBeVisible();
  });
}

test('connect Discord alongside Telegram and set a separate voice language', async ({
  page,
  baseURL,
}) => {
  const botUrl = consentUrl(baseURL);
  const profile = makeProfile({
    id: 'messenger-user',
    telegramBotUsername: 'TestBot',
    whatsappBotPhone: '15550102030',
    whatsapp: { implemented: true, linked: false },
    language: 'en',
    telegram: { id: '123' },
    discord: { implemented: true, linked: false, botId: '123456789012345678' },
  });
  await mockBaseRoutes(page, () => profile);
  await page.route('**/api/profile', (route) => {
    if (route.request().method() === 'PATCH') {
      const data: unknown = route.request().postDataJSON();
      expect(data).toEqual({ voiceLanguage: 'ru' });
      profile.voice_language = 'ru';
    }
    return route.fulfill({ json: profile });
  });
  await page.route('**/api/account/discord', (route) => route.fulfill({ json: pending(botUrl) }));
  await page.route('**/api/account/discord/status**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('challenge')).toBe(challenge);
    if (profile.discord) {
      profile.discord.linked = true;
    }
    return route.fulfill({ json: { status: 'approved' } });
  });
  await page.goto('/connections/messengers');
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  await expect(page.locator('#voice-language')).toContainText('Detect automatically');
  // WebKit does not focus buttons on pointer clicks. Test keyboard focus restoration.
  await page.locator('html:not([data-booting])').waitFor();
  await page.locator('#voice-language').press('Enter');
  const picker = page.getByRole('dialog', { name: 'Voice message language' });
  await expect(picker.locator('button[aria-pressed=true]')).toHaveText('Detect automatically');
  await picker.getByRole('button', { name: 'Русский' }).press('Enter');
  await expect.poll(() => profile.voice_language).toBe('ru');
  await expect(page.locator('#voice-language')).toBeFocused();
  const consent = page.waitForEvent('popup');
  const chat = page.getByRole('link', { name: 'Open Daymerit in Discord' });
  await expect(chat).toHaveCount(0);
  await expect(page.locator('#whatsapp-open-bot')).toHaveCount(0);
  await expect(page.locator('#discord-account-state')).toHaveText('Not connected');
  await page.locator('#link-discord').click();
  const popup = await consent;
  await expect(popup).toHaveURL(botUrl);
  await popup.close();
  await expect(page.locator('input[readonly]')).toHaveCount(0);
  await expect(page.locator('#discord-account-state')).toHaveText('Confirm in Discord');
  await expect(page.locator('#discord-account-state')).toHaveText('Connected', { timeout: 8000 });
  await expect(page.locator('#voice-language')).toContainText('Русский');
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(chat).toHaveAttribute('href', 'https://discord.com/users/123456789012345678');
  await expect(page.locator('#messengers-settings')).toContainText('/start');
  await expect(page.locator('#whatsapp-open-bot')).toHaveCount(0);
  for (const [selector, count] of [
    ['a[id$="-open-bot"]', 2],
    ['button[id^="link-"]', 3],
  ] as const) {
    const columns = await page.locator(`#messengers-settings ${selector}`).evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, width } = button.getBoundingClientRect();
        return [x, width];
      }),
    );
    expect(columns).toHaveLength(count);
    expect(columns).toEqual(Array(count).fill(columns[0]));
  }
  await page.reload();
  const openChat = page.waitForEvent('popup');
  await chat.click();
  const bot = await openChat;
  await expect(bot).toHaveURL('https://discord.com/users/123456789012345678');
  await bot.close();
  const voiceRow = page.locator('#voice-language');
  expect(await voiceRow.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
});

test('Discord callback runs under its CSP with a warm app shell and clears the code', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const bot = '123456789012345678';
  await page.route('**/api/auth/discord/complete', (route) => route.fulfill({ json: { bot } }));
  const complete = page.waitForRequest('**/api/auth/discord/complete');
  const response = await page.goto(`/api/auth/discord/callback?state=${challenge}&code=example`);
  expect(response?.headers()['content-security-policy']).toContain("script-src 'nonce-");
  const request = await complete;
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toEqual({ state: challenge, code: 'example' });
  expect(request.headers().referer).toMatch(/\/api\/auth\/discord\/callback$/);
  await expect(page).toHaveURL(`https://discord.com/users/${bot}`);
});

test('Discord as a second sign-in finishes First Day and keeps replay in Settings', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const discord = { implemented: true, linked: false, botId: '123456789012345678' };
  const profile = makeProfile({ id: 'first-day-discord', discord });
  await mockBaseRoutes(page, () => profile);
  await page.route('**/api/account/discord', (route) =>
    route.fulfill({ json: pending(consentUrl(baseURL)) }),
  );
  await page.route('**/api/account/discord/status**', (route) => {
    discord.linked = true;
    return route.fulfill({ json: { status: 'approved' } });
  });
  await page.goto('/');
  const opener = page.locator('#first-day-connect-messengers');
  await opener.click();
  const consent = page.waitForEvent('popup');
  await page.locator('#link-discord').click();
  const popup = await consent;
  await popup.close();
  await expect(page.locator('#discord-account-state')).toHaveText('Connected', { timeout: 8000 });
  await page.getByRole('button', { name: 'Back to calendar' }).click();
  await expect(opener).toBeHidden();
  await expect(page.locator('#first-day-replay')).toBeHidden();
  await expect(page.locator('#connections-trigger')).toBeFocused();
  await page.locator('#settings-trigger').click();
  await page.locator('#settings-replay-first-day').click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
});

test('Discord approval shows a profile refresh failure in the open guide', async ({
  page,
  baseURL,
}) => {
  const account = makeProfile({
    id: 'discord-refresh',
    discord: { implemented: true, linked: false, botId: '123456789012345678' },
  });
  await mockBaseRoutes(page, () => account);
  await page.route('**/api/account/discord', (route) =>
    route.fulfill({ json: pending(consentUrl(baseURL)) }),
  );
  await page.route('**/api/account/discord/status**', async (route) => {
    await page.route('**/api/profile', (request) => request.fulfill({ status: 503, json: {} }));
    await route.fulfill({ json: { status: 'approved' } });
  });
  await page.goto('/connections/messengers');
  const consent = page.waitForEvent('popup');
  await page.locator('#link-discord').click();
  const popup = await consent;
  await popup.close();
  await expect(page.locator('#connect-page-error')).toBeVisible({ timeout: 8000 });
  await expect(page.locator('#discord-account-state')).toHaveText('Not connected');
  await expect(page.locator('#discord-open-bot')).toHaveCount(0);
});

test('Discord link review points to the bot and keeps polling after consent', async ({
  page,
  baseURL,
}) => {
  const profile = makeProfile({
    id: 'discord-review',
    discord: { implemented: true, linked: false, botId: '123456789012345678' },
  });
  await mockBaseRoutes(page, () => profile);
  await page.route('**/api/account/discord', (route) =>
    route.fulfill({ json: pending(consentUrl(baseURL)) }),
  );
  let merged = false;
  await page.route('**/api/account/discord/status**', (route) =>
    route.fulfill({
      json: merged ? { status: 'approved' } : { status: 'pending', reviewInChat: true },
    }),
  );
  await page.goto('/connections/messengers');
  const consent = page.waitForEvent('popup');
  await page.locator('#link-discord').click();
  await (await consent).close();
  const section = page.locator('#messengers-settings');
  await expect(section).toContainText('/merge');
  await expect(section).toContainText('/unlink');
  const review = page.waitForEvent('popup');
  await page.locator('#link-discord').click();
  const chat = await review;
  await expect(chat).toHaveURL('https://discord.com/users/123456789012345678');
  await chat.close();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  profile.discord!.linked = true;
  merged = true;
  await expect(page.locator('#discord-account-state')).toHaveText('Connected', { timeout: 8000 });
  await expect(section).not.toContainText('/merge');
});

test('unconfigured Discord explains why Connect is disabled', async ({ page }) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'user-1' }));
  await page.goto('/connections/messengers');
  const row = page.getByRole('group', { name: 'Discord', exact: true });
  await expect(row).toContainText('Discord is not configured.');
  await expect(row.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled();
});

test('two messengers without email finish First Day and either can be disconnected', async ({
  page,
}) => {
  const profile = makeProfile({
    id: 'messenger-pair',
    email: null,
    emailVerified: false,
    whatsapp: { implemented: true, linked: true },
    discord: { implemented: true, linked: true, botId: '123456789012345678' },
  });
  await mockBaseRoutes(page, () => profile);
  await page.goto('/');
  await expect(page.locator('#calendar-month-label')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await expect(page.locator('#first-day-replay')).toBeHidden();
  await page.goto('/connections/messengers');
  await expect(page.locator('#link-discord')).toBeEnabled();
  await expect(page.locator('#link-whatsapp')).toBeEnabled();
  profile.whatsapp.linked = false;
  // A stale Telegram link without a configured bot cannot take over sign-in.
  profile.telegram = { id: '12345' };
  await page.reload();
  await expect(page.locator('#link-discord')).toBeDisabled();
  const hint = page.locator('#discord-disconnect-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText(
    'To disconnect, first verify an email or connect another messenger.',
  );
  await expect(page.locator('#link-discord')).toHaveAccessibleDescription(
    /To disconnect, first verify an email/,
  );
  await page.goto('/');
  await expect(page.locator('#first-day-replay')).toBeVisible();
});
