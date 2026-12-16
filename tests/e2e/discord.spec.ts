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
  await page.goto('/');
  await expect(page.locator('#telegram-start')).toBeHidden();
  const consent = page.waitForEvent('popup');
  await page.locator('#discord-start').click();
  const popup = await consent;
  await expect(popup).toHaveURL(botUrl);
  await popup.close();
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
});

test('connect Discord alongside Telegram and set a separate voice language', async ({
  page,
  baseURL,
}) => {
  const botUrl = consentUrl(baseURL);
  const profile = makeProfile({
    id: 'messenger-user',
    language: 'en',
    telegram: { id: '123' },
    discord: { implemented: true, linked: false },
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
  await page.locator('#voice-language').click();
  const picker = page.getByRole('dialog', { name: 'Voice message language' });
  await expect(picker.locator('button[aria-pressed=true]')).toHaveText('Detect automatically');
  await picker.getByRole('button', { name: 'Русский' }).click();
  await expect.poll(() => profile.voice_language).toBe('ru');
  await expect(page.locator('#voice-language')).toBeFocused();
  const consent = page.waitForEvent('popup');
  await page.locator('#link-discord').click();
  const popup = await consent;
  await expect(popup).toHaveURL(botUrl);
  await popup.close();
  await expect(page.locator('input[readonly]')).toHaveCount(0);
  await expect(page.locator('#discord-link-open')).toHaveAttribute('href', botUrl);
  await expect(page.locator('#discord-account-state')).toHaveText('Connected', { timeout: 8000 });
  await expect(page.locator('#voice-language')).toContainText('Русский');
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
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
