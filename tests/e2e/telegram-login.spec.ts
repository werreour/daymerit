import { test, expect } from '@playwright/test';

for (const blocked of [false, true]) {
  test(`Telegram opens directly and preserves layout (popup blocked: ${blocked})`, async ({
    page,
    context,
  }) => {
    if (blocked) {
      await page.addInitScript(() => {
        window.open = () => null;
      });
    }
    await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
    await page.route('**/api/auth/status', (route) =>
      route.fulfill({ json: { status: 'pending' } }),
    );
    let requests = 0;
    await page.route('**/api/auth/request', async (route) => {
      requests++;
      await route.fulfill({
        json: {
          status: 'pending',
          expiresAt: Date.now() + 60_000,
          botUrl: 'https://t.me/DaymeritDemoBot?start=demo',
        },
      });
    });
    await context.route('https://t.me/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Telegram approval preview</title>' }),
    );
    await page.goto('/');
    const button = page.getByRole('button', { name: 'Continue with Telegram', exact: true });
    await expect(button).toBeVisible();
    await button.click();
    expect(requests).toBe(0);
    await expect(page.locator('#telegram-agreement')).not.toBeChecked();
    await page.locator('#telegram-agreement').check();
    const headingBefore = await page.locator('#auth-heading').boundingBox();
    const buttonBefore = await button.boundingBox();
    const popup = blocked ? undefined : page.waitForEvent('popup');
    await button.click();
    const reopen = page.getByRole('link', { name: 'Open Telegram', exact: true });
    await expect(reopen).toBeVisible();
    await expect(button).toBeHidden();
    await expect(page.locator('#connection-message')).toContainText('approve this browser');
    expect(requests).toBe(1);
    const headingAfter = await page.locator('#auth-heading').boundingBox();
    const buttonAfter = await reopen.boundingBox();
    expect(headingAfter?.y).toBe(headingBefore?.y);
    expect(buttonAfter?.y).toBe(buttonBefore?.y);
    expect(buttonAfter?.height).toBe(buttonBefore?.height);
    if (popup) {
      const telegram = await popup;
      await expect(telegram).toHaveURL('https://t.me/DaymeritDemoBot?start=demo');
      await telegram.close();
    } else {
      await expect(reopen).toHaveAttribute('href', 'https://t.me/DaymeritDemoBot?start=demo');
      await expect(reopen).toBeFocused();
    }
  });
}

test('returning to tab while signed out preserves active Telegram polling and email inputs', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let statusPolls = 0;

  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  await page.route('**/api/auth/request', (route) =>
    route.fulfill({
      json: {
        status: 'pending',
        expiresAt: new Date('2026-12-08T12:05:00Z').getTime(),
        botUrl: 'https://t.me/DaymeritDemoBot?start=stay-alive',
      },
    }),
  );
  await page.route('**/api/auth/status', (route) => {
    statusPolls += 1;
    return route.fulfill({ json: { status: 'pending' } });
  });

  await page.goto('/');
  await page.locator('#auth-email').fill('keep.me@example.test');
  await page.locator('#auth-password').fill('unsaved-password-123');
  await page.locator('#telegram-agreement').check();
  await page.getByRole('button', { name: 'Continue with Telegram', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open Telegram', exact: true })).toBeVisible();

  // Simulate returning from Telegram/password manager >1s later while still signed out.
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(3000);

  await expect(page.getByRole('link', { name: 'Open Telegram', exact: true })).toBeVisible();
  await expect(page.locator('#auth-email')).toHaveValue('keep.me@example.test');
  await expect(page.locator('#auth-password')).toHaveValue('unsaved-password-123');
  expect(statusPolls).toBeGreaterThanOrEqual(2);
});
