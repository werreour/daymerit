import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';
import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { signup } from './support/email-auth.js';
import { catalogs } from '../../src/client/i18n/register.js';

test.use({ locale: 'en-GB' });

test('Settings saves a monthly target and day/week/month totals stay proportional', async ({
  page,
  request,
}, testInfo) => {
  await signup(page, request);
  await page.goto('/?month=2026-12');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const section = page.locator('#target-settings');
  await page.locator('#target-toggle').click();
  await section.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.locator('#target-points')).toHaveValue('620');
  await page.locator('#target-points').fill('310');
  const response = page.waitForResponse(
    (result) => result.request().method() === 'PATCH' && result.url().endsWith('/api/profile'),
  );
  await section.getByRole('button', { name: 'Save target' }).click();
  const saved = await response;
  expect(saved.status()).toBe(200);
  const profile = z
    .object({
      target: z.object({ period: z.string(), points: z.number(), usesDefaultTarget: z.boolean() }),
    })
    .parse(await saved.json());
  expect(profile.target).toEqual({ period: 'month', points: 310, usesDefaultTarget: false });
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await page.goto('/month/2026-12/review');
  await expect(page.locator('#panel-content').getByText('/ 310', { exact: true })).toBeVisible();
  await page.goto('/day/2026-12-05/review');
  await expect(page.locator('#panel-content').getByText('/ 10', { exact: true })).toBeVisible();
  if (testInfo.project.name === 'desktop') {
    await expect(
      page.locator('#panel-content').getByRole('heading', { name: 'Day', exact: true }),
    ).toBeVisible();
  } else {
    await expect(
      page.locator('#side-panel').getByRole('heading', { name: '5 December', exact: true }),
    ).toBeVisible();
  }
  await page.goto('/week/2026-12-07');
  await expect(page.locator('#panel-content').getByText('/ 70', { exact: true })).toBeVisible();
});

test.describe('localized browser titles', () => {
  test('an English user sees an English title and explicit changes stay synchronized', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
    await expect(page).toHaveTitle(catalogs.en['Daymerit — activity calendar']!);
    await page.locator('#login-language').click();
    await page.getByRole('radio', { name: 'Русский', exact: true }).click();
    await expect(page).toHaveTitle(catalogs.ru['Daymerit — activity calendar']!);
    await page.getByRole('radio', { name: 'English', exact: true }).click();
    await expect(page).toHaveTitle(catalogs.en['Daymerit — activity calendar']!);
  });
});

test('calendar and target settings fit and translate in every language', async ({
  page,
}, testInfo) => {
  test.slow();
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  for (const language of SUPPORTED_LANGUAGES) {
    await page.goto(`/?month=2026-12&lang=${language}`);
    await expect(page).toHaveTitle(catalogs[language]['Daymerit — activity calendar']!);
    await page.locator('#settings-trigger').click();
    const calendar = page.locator('#calendar-settings');
    await expect(page.locator('#calendar-toggle')).toContainText(
      catalogs[language]['Time zone and first day of the week']!,
    );
    await expect(page.locator('#calendar-toggle')).toContainText(
      catalogs[language]['Date and time formats']!,
    );
    await page.locator('#calendar-toggle').click();
    await expect(calendar.locator('#calendar-weekStart')).toBeVisible();
    expect(await calendar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await calendar.screenshot({
      path: `output/playwright/calendar-${testInfo.project.name}-${language}.png`,
    });
    await page.locator('#settings-back').click();
    const section = page.locator('#target-settings');
    await expect(page.locator('#target-toggle')).toContainText(catalogs[language]['Point target']!);
    await expect(page.locator('#target-summary')).toHaveText(
      catalogs[language]['{points} per day']!.replace('{points}', '20'),
    );
    expect(
      await page
        .locator('#target-toggle')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
    await page.locator('#target-toggle').click();
    await expect(section.locator('button[aria-pressed]')).toHaveCount(3);
    expect(
      await section.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
    await section.screenshot({
      path: `output/playwright/target-${testInfo.project.name}-${language}.png`,
    });
  }
});

test('extreme target drafts stay editable and closing Settings does not lose a completed save', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const section = page.locator('#target-settings');
  await page.locator('#target-toggle').click();
  const input = page.locator('#target-points');
  await input.fill('100000');
  await section.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(input).toHaveValue('100000');
  await section.getByRole('button', { name: 'Month', exact: true }).click();
  await input.fill('0.01');
  await section.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(input).toHaveValue('0.01');
  await input.fill('30');
  let release = () => {};
  let markPersisted = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const persisted = new Promise<void>((resolve) => {
    markPersisted = resolve;
  });
  await page.route('**/api/profile', async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    markPersisted();
    await held;
    await route.fulfill({ response });
  });
  await section.getByRole('button', { name: 'Save target' }).click();
  await persisted;
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  const completed = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/profile'),
  );
  release();
  expect((await completed).status()).toBe(200);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#target-settings')).toBeHidden();
  await expect(page.locator('#target-summary')).toContainText('30');
  await page.locator('#target-toggle').click();
  await expect(input).toHaveValue('30');
});

test('a failed target save preserves the draft for retry', async ({ page, request }) => {
  await signup(page, request);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const section = page.locator('#target-settings');
  await page.locator('#target-toggle').click();
  await section.getByRole('button', { name: 'Month', exact: true }).click();
  await page.locator('#target-points').fill('500');
  await page.route('**/api/profile', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 500, json: { error: 'Could not save.' } });
      return;
    }
    await route.continue();
  });
  await section.getByRole('button', { name: 'Save target' }).click();
  await expect(page.locator('#settings-error')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Save target' })).toBeEnabled();
  await expect(page.locator('#target-points')).toHaveValue('500');
  await expect(section.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.unroute('**/api/profile');
  const retry = page.waitForResponse(
    (result) => result.request().method() === 'PATCH' && result.url().endsWith('/api/profile'),
  );
  await section.getByRole('button', { name: 'Save target' }).click();
  const saved = await retry;
  expect(saved.status()).toBe(200);
  expect(await saved.json()).toMatchObject({ target: { period: 'month', points: 500 } });
  await expect(page.locator('#settings-error')).toBeHidden();
});
