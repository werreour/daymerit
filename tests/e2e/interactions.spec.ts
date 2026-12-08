import { test, expect } from '@playwright/test';

test('month picker keyboard selection, calendar SVG shape, and passive refresh focus preservation', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await expect(page.locator('#range')).toHaveText('December');
  await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');

  await expect(page.locator('.calendar-shape path')).toHaveAttribute('d', /^M \d/);

  const pickMonth = page.locator('#pick-month');
  await pickMonth.focus();
  await expect(pickMonth).toBeFocused();
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(pickMonth).toBeFocused();

  await pickMonth.click();
  await expect(page.locator('#month-picker')).toBeVisible();
  const trigger = page.locator('#month-trigger');
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#month-options')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#month-options')).toBeHidden();
  await expect(page.locator('#month-picker')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('#month-options')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('#month-options')).toBeHidden();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.locator('#month-picker')).toBeHidden();
  await expect(page.locator('#range')).toHaveText('December');
});

test('language switching on sign-in updates the interface immediately without reload', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await page.locator('#login-language').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.getByRole('radio', { name: 'Deutsch', exact: true }).click();
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('#login-language-value')).toHaveText('Deutsch');
  await expect(page.locator('#auth-heading')).not.toHaveText('Welcome back');
});
