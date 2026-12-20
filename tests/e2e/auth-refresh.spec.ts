import { test, expect } from '@playwright/test';

import {
  calendarProfile as makeProfile,
  deferred,
  safeFulfill,
  heldRequest,
} from './support/api.js';

import { triggerPassiveRefresh } from './support/passive-refresh.js';
test('A9: Telegram login handles missing expiresAt and preserves an in-flight poll on focus', async ({
  page,
  context,
  isMobile,
}) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.clock.install({ time: new Date('2026-12-09T12:00:00Z') });

  let authenticated = false;
  let requestCalls = 0;
  let statusCalls = 0;
  const firstPollGate = deferred();
  const firstPollSent = deferred();

  await page.route('**/api/profile', (route) =>
    authenticated
      ? route.fulfill({
          json: makeProfile('user-1', {
            email: null,
            emailVerified: false,
            telegram: { id: '123' },
            telegramBotUsername: 'TestBot',
            hasMcpConnection: false,
          }),
        })
      : route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: { month: '2026-12', days: [], months: [], snapshot: 1 },
    }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  await page.route('**/api/auth/request', async (route) => {
    requestCalls += 1;
    // Omit expiresAt to verify missing/null expiresAt does not trigger instant expiration.
    await route.fulfill({
      json: {
        status: 'pending',
        expiresAt: null,
        botUrl: 'https://t.me/DaymeritDemoBot?start=demo',
      },
    });
  });
  await page.route('**/api/auth/status', async (route) => {
    statusCalls += 1;
    if (statusCalls === 1) {
      await firstPollGate.promise;
      await route.fulfill({ json: { status: 'pending' } });
      firstPollSent.resolve();
      return;
    }
    authenticated = true;
    await safeFulfill(route, { json: { status: 'approved' } });
  });
  await context.route('https://t.me/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Telegram</title>' }),
  );

  await page.goto('/');
  const startButton = page.locator('#telegram-start');
  await expect(startButton).toBeVisible();
  if (isMobile) {
    await startButton.tap();
  } else {
    await startButton.click();
  }
  await expect(page.locator('#telegram-login')).toBeVisible();
  await expect(page.locator('#telegram-login')).toBeFocused();

  // Advance clock so the first poll starts and hangs on firstPollGate.
  await page.clock.runFor(1600);
  await expect.poll(() => statusCalls).toBe(1);
  await expect(page.locator('#connection-message')).not.toContainText('expired');

  // Returning from Telegram must preserve poll #1 and the current challenge.
  await page.clock.fastForward(3000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(startButton).toBeHidden();
  await expect(page.locator('#telegram-login')).toBeVisible();
  expect(requestCalls).toBe(1);
  expect(statusCalls).toBe(1);

  // The pending result schedules poll #2 without starting a new login request.
  firstPollGate.resolve();
  await firstPollSent.promise;
  await expect
    .poll(
      async () => {
        await page.clock.runFor(500);
        return statusCalls;
      },
      { intervals: [50] },
    )
    .toBe(2);
  await expect(page.locator('#calendar-widget')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
  await expect(page.locator('#first-day-connect-messengers')).toContainText('Telegram · Connected');
  expect(requestCalls).toBe(1);
  expect(statusCalls).toBeGreaterThanOrEqual(2);
});

test('A10 & A27: Email completion submits after invalid email, strips #email on capture, aborts stale submit, and gates aria-describedby', async ({
  page,
}) => {
  const completion = heldRequest(page);
  let completeCalls = 0;

  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
  await page.route('**/api/auth/email/inspect', (route) =>
    route.fulfill({
      json: {
        salt: '01'.repeat(16),
        settingPassword: true,
        purpose: 'reset',
        language: 'en',
      },
    }),
  );
  await page.route('**/api/auth/email/complete', async (route) => {
    completeCalls += 1;
    await completion.hold(route, { error: 'Stale error should be ignored.' }, 400);
  });

  await page.goto('/');
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#auth-password')).not.toHaveAttribute('aria-describedby', /.+/);

  // Enter an invalid email value before opening an #email= completion link.
  await page.locator('#auth-email').fill('alice');
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await triggerPassiveRefresh(page);

  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await expect(page.locator('#auth-email')).toBeHidden();
  await expect(page.locator('#auth-email')).toBeDisabled();
  await expect(page.locator('#auth-password')).toHaveAttribute('aria-describedby', 'password-help');

  await expect(page).not.toHaveURL(/#email=/);
  // Returning to sign in clears the in-memory token so a passive refresh stays on login.
  await page.locator('#auth-mode').click();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  expect(await page.evaluate(() => location.hash)).toBe('');
  await page.locator('#auth-email').fill('keep-this@example.test');
  await page.locator('#auth-password').fill('keep-this-password');
  await triggerPassiveRefresh(page, 5000);
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#auth-email')).toHaveValue('keep-this@example.test');
  await expect(page.locator('#auth-password')).toHaveValue('keep-this-password');

  // Re-opening the same link must work immediately, without a passive refresh.
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await page.locator('#auth-mode').click();
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await page.locator('#auth-mode').click();

  // Re-enter completion mode with invalid email still present in the hidden input and submit.
  await page.locator('#auth-email').fill('still-not-an-email');
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await triggerPassiveRefresh(page, 8000);
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');

  await page.locator('#auth-password').fill('Z8!qT5@mR2');
  await page.locator('#email-auth-submit').click();
  await completion.reached;
  expect(completeCalls).toBe(1);

  // Switching mode mid-request aborts it, resets submitting state, and ignores late responses.
  await page.locator('#auth-mode').click();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#email-auth-submit')).toBeEnabled();
  await completion.release();
  await expect(page.locator('#connection-message')).toBeHidden();
});
