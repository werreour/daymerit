import { test, expect } from '@playwright/test';

for (const blocked of [false, true]) {
  test(`Telegram opens directly and preserves layout (popup blocked: ${blocked})`, async ({
    page,
    context,
  }) => {
    if (blocked)
      await page.addInitScript(() => {
        window.open = () => null;
      });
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
