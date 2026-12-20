import { test, expect } from '@playwright/test';
import { deferred, makeProfile, mockBaseRoutes } from './support/api.js';

const challenge = 'a'.repeat(43);
const botUrl = `https://wa.me/15550102030?text=${encodeURIComponent(`Hi! I’m here from Daymerit. My verification code is\ndm_auth_${challenge}`)}`;
function pending() {
  return { status: 'pending', challenge, expiresAt: Date.now() + 60000, botUrl };
}

test('WhatsApp sign-in works without Telegram and keeps the deep link available if a popup is blocked', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) =>
    route.fulfill({ json: { telegram: false, whatsapp: true } }),
  );
  await page.route('**/api/auth/whatsapp/request', (route) => route.fulfill({ json: pending() }));
  await page.route('**/api/auth/status', (route) => route.fulfill({ json: { status: 'denied' } }));
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto('/');
  await expect(page.locator('#telegram-start')).toBeHidden();
  await page.locator('#whatsapp-start').click();
  await expect(page.getByRole('link', { name: 'Open WhatsApp' })).toHaveAttribute('href', botUrl);
  await expect(page.locator('#connection-message')).toHaveText(
    'Send the prefilled message in WhatsApp to sign in.',
  );
  await expect(page.locator('#connection-message')).toHaveText(
    'Sign-in was declined in WhatsApp.',
    { timeout: 6000 },
  );
  await expect(page.locator('#whatsapp-start')).toBeVisible();
});

test('connect WhatsApp alongside Telegram and set a separate voice language', async ({ page }) => {
  const profile = makeProfile({
    id: 'messenger-user',
    language: 'en',
    telegram: { id: '123' },
    telegramBotUsername: 'TestBot',
    whatsappBotPhone: '15550102030',
    whatsapp: { implemented: true, linked: false },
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
  await page.route('**/api/account/whatsapp', (route) => route.fulfill({ json: pending() }));
  await page.route('**/api/account/whatsapp/status**', (route) => {
    expect(new URL(route.request().url()).searchParams.get('challenge')).toBe(challenge);
    profile.whatsapp.linked = true;
    return route.fulfill({ json: { status: 'approved' } });
  });
  await page.goto('/connections/messengers');
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  await expect(page.locator('#voice-language')).toContainText('Detect automatically');
  const autoHint = page.getByText('We detect the language you speak.', { exact: false });
  await expect(autoHint).toBeVisible();
  const whatsapp = page.locator('#whatsapp-open-bot');
  await expect(whatsapp).toHaveCount(0);
  await expect(page.locator('#telegram-open-bot')).toHaveAttribute('href', 'https://t.me/TestBot');
  await page.locator('#voice-language').click();
  const picker = page.getByRole('dialog', { name: 'Voice message language' });
  await expect(picker.locator('button[aria-pressed=true]')).toHaveText('Detect automatically');
  await picker.getByRole('button', { name: 'Русский' }).click();
  await expect.poll(() => profile.voice_language).toBe('ru');
  await expect(autoHint).toBeHidden();
  await expect(
    page.getByText('Replies use your Daymerit language.', { exact: false }),
  ).toBeVisible();
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: 'Mock chat' }));
  const handoff = page.waitForEvent('popup', { timeout: 4500 });
  await page.locator('#link-whatsapp').click();
  const verification = await handoff;
  await expect(verification).toHaveURL(botUrl);
  await verification.close();
  await expect(page.locator('#whatsapp-account-state')).toHaveText('Confirm in WhatsApp');
  await expect(whatsapp).toHaveCount(0);
  await expect(page.locator('#whatsapp-account-state')).toHaveText('Connected', { timeout: 8000 });
  await expect(whatsapp).toHaveAttribute('href', 'https://wa.me/15550102030');
  const popup = page.waitForEvent('popup');
  await whatsapp.press('Enter');
  const chat = await popup;
  await expect(chat).toHaveURL('https://wa.me/15550102030');
  await chat.close();
  await expect(page.locator('#voice-language')).toContainText('Русский');
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const voiceRow = page.locator('#voice-language');
  expect(await voiceRow.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
});

test('a blocked WhatsApp handoff reuses the same Connect button and challenge', async ({
  page,
}) => {
  const profile = makeProfile({ id: 'blocked', whatsapp: { implemented: true, linked: false } });
  await mockBaseRoutes(page, () => profile);
  const gate = deferred();
  let starts = 0;
  await page.route('**/api/account/whatsapp', async (route) => {
    starts++;
    await gate.promise;
    return route.fulfill({ json: pending() });
  });
  await page.route('**/api/account/whatsapp/status**', (route) =>
    route.fulfill({ json: { status: 'pending' } }),
  );
  await page.context().route('https://wa.me/**', (route) => route.fulfill({ body: 'Mock chat' }));
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    window.open = () => {
      window.open = open;
      return null;
    };
  });
  await page.goto('/connections/messengers');
  const row = page.getByRole('group', { name: 'WhatsApp' });
  const connect = row.getByRole('button', { name: 'Connect' });
  const width = await connect.evaluate((button) => button.getBoundingClientRect().width);
  await connect.click();
  await expect(connect).toBeDisabled();
  await expect(connect).toHaveAttribute('aria-busy', 'true');
  await expect(connect).toHaveCSS('cursor', 'progress');
  expect(await connect.evaluate((button) => button.getBoundingClientRect().width)).toBe(width);
  gate.resolve();
  await expect(row).toContainText('Confirm in WhatsApp');
  await expect(connect).toBeEnabled();
  await expect(connect).not.toHaveAttribute('aria-busy', 'true');
  expect(await connect.evaluate((button) => button.getBoundingClientRect().width)).toBe(width);
  await expect(row.locator('a,button')).toHaveCount(1);
  const reopened = page.waitForEvent('popup');
  await connect.click();
  const chat = await reopened;
  await expect(chat).toHaveURL(botUrl);
  await chat.close();
  expect(starts).toBe(1);
});

test('WhatsApp Connect closes the reserved tab when approval needs the current page', async ({
  page,
}) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'approval' }));
  await page.route('**/api/account/whatsapp', (route) =>
    route.fulfill({
      status: 202,
      json: {
        status: 'approval_required',
        account: 'approval',
        channel: 'email',
        challenge: crypto.randomUUID(),
      },
    }),
  );
  await page.goto('/connections/messengers');
  const popup = page.waitForEvent('popup');
  const connect = page.locator('#link-whatsapp');
  await connect.click();
  const blank = await popup;
  await expect(page.locator('#approval-proof')).toBeVisible();
  await expect.poll(() => blank.isClosed()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(connect).toBeEnabled();
  await expect(page.locator('#whatsapp-account-state')).toHaveText('Not connected');
});

test('WhatsApp Connect stays available before a sender is configured', async ({ page }) => {
  const profile = makeProfile({
    id: 'messenger-user',
    language: 'en',
    whatsapp: { implemented: false, linked: false },
  });
  await mockBaseRoutes(page, () => profile);
  await page.route('**/api/account/whatsapp', (route) =>
    route.fulfill({
      status: 503,
      json: { code: 'WHATSAPP_UNAVAILABLE', error: 'WhatsApp is not configured.' },
    }),
  );
  await page.goto('/connections/messengers');
  await expect(page.locator('#whatsapp-open-bot')).toHaveCount(0);
  await expect(page.locator('#whatsapp-account-state')).toHaveText('Not connected');
  await page.locator('#link-whatsapp').click();
  await expect(page.getByText('WhatsApp is not configured.', { exact: true })).toBeVisible();
  await expect(page.locator('#link-whatsapp')).toBeEnabled();
});

test('voice picker follows touch, keyboard and reduced motion preferences', async ({
  page,
  isMobile,
}) => {
  const profile = makeProfile({ id: 'prefs', language: 'en' });
  await mockBaseRoutes(page, () => profile);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'vibrate', {
      value: () => {
        const root = document.documentElement;
        root.dataset.pulses = String(Number(root.dataset.pulses ?? 0) + 1);
        return true;
      },
    });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/connections/messengers');
  const button = page.locator('#voice-language');
  if (isMobile) {
    await button.tap();
    await expect(page.locator('html')).toHaveAttribute('data-pulses', '1');
  } else {
    await expect(button).toBeVisible();
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
  }
  const picker = page.getByRole('dialog', { name: 'Voice message language' });
  await expect(picker).toBeVisible();
  await expect(picker).toHaveCSS('transition-duration', '0s');
  const first = picker.getByRole('button', { name: 'Detect automatically' });
  await first.press('ArrowDown');
  await expect(picker.getByRole('button', { name: 'English' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(button).toBeFocused();
  await expect(button).toContainText('Detect automatically');
});
