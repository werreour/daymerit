import { test, expect } from '@playwright/test';

test('public notices are accessible before sign-in and cached for offline reading', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
  });
  await page.locator('.auth-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await expect(page.getByRole('main')).toContainText('at least one month');
  await expect(page.getByRole('main')).toContainText('inactivity');
  await expect(page.getByRole('main')).toContainText('Nothing here excludes rights');
  await page
    .getByRole('navigation', { name: 'Legal pages' })
    .getByRole('link', { name: 'Privacy' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await expect(page.getByRole('main')).toContainText('not end-to-end encrypted');
  await expect(page.getByRole('main')).toContainText('xAI');
  await expect(page.getByRole('main')).toContainText('help@daymerit.io');
  expect(await page.locator('style').count()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('main').evaluate(async (main) => {
    await Promise.all(main.getAnimations().map((animation) => animation.finished));
  });
  await page.screenshot({ path: `output/ui-review/legal-privacy-${testInfo.project.name}.png` });
  await context.setOffline(true);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await context.setOffline(false);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('signed-in Settings links to the same public terms', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('.settings-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
});

test('registration requires an unchecked agreement without changing existing sign-in', async ({
  page,
}) => {
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  let sends = 0;
  await page.route('**/api/auth/register', async (route) => {
    sends++;
    await route.fulfill({ json: { status: 'check_email' }, status: 202 });
  });
  await page.goto('/');
  await expect(page.locator('#registration-agreement')).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Continue with Telegram', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  const agreement = page.locator('#registration-agreement');
  await expect(agreement).not.toBeChecked();
  expect((await agreement.boundingBox())?.height).toBe(20);
  await expect(agreement).toHaveAttribute('required', '');
  await page.locator('#auth-email').fill('consent@example.test');
  await page.getByRole('button', { name: 'Send verification email' }).click();
  expect(sends).toBe(0);
  expect(
    await agreement.evaluate((input) => (input as HTMLInputElement).validity.valueMissing),
  ).toBe(true);
  await page.getByRole('button', { name: 'Continue with Telegram', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Continue with Telegram', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#registration-agreement-row a').first()).toHaveAttribute(
    'target',
    '_blank',
  );
  await agreement.check();
  await page.getByRole('button', { name: 'Send verification email' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  expect(sends).toBe(1);
});
