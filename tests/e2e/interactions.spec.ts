import { INFO } from './support/origins.js';
import { test, expect } from '@playwright/test';

test('language lists share the calendar motion and respect reduced motion', async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('animationstart', ({ target }) => {
      if (target instanceof HTMLElement) {
        target.dataset.starts = String(Number(target.dataset.starts ?? 0) + 1);
      }
    });
  });
  for (const [path, trigger, list] of [
    [`${INFO}/`, 'header summary', 'header [role=radiogroup]'],
    [
      '/connections/mcp',
      '[data-connect-language-picker] summary',
      '[data-connect-language-picker] [role=radiogroup]',
    ],
    ['/', '#login-language', '#language-options'],
    ['/?month=2026-12', '#calendar-language', '#calendar-language-menu'],
  ] as const) {
    await page.setExtraHTTPHeaders(
      trigger === '#calendar-language' || path === '/connections/mcp'
        ? { 'x-preview-fixture': 'true' }
        : {},
    );
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(path);
    await page.locator(trigger).click();
    const options = page.locator(list);
    await expect(options).toBeVisible();
    await expect(options).toHaveCSS('animation-duration', '0.14s');
    await expect(options).toHaveAttribute('data-starts', '1');
    await options.evaluate((element) => element.removeAttribute('data-starts'));
    const toggle = page.locator(
      trigger === '#login-language' ? '#settings-language summary' : trigger,
    );
    await toggle.click();
    await expect(options).toBeHidden();
    await toggle.click();
    await expect(options).toBeVisible();
    await expect(options).toHaveAttribute('data-starts', '1');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(options).toHaveCSS('animation-name', 'none');
  }
});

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

test('a language selected at sign-in survives reload after an information site handoff', async ({
  page,
}) => {
  await page.goto('/?lang=de&from=info');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await page.locator('#login-language').click();
  await page.getByRole('radio', { name: 'Français', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  expect(new URL(page.url()).searchParams.has('lang')).toBe(false);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
});
