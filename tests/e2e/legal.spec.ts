import { SUPPORT_EMAIL } from '../../src/client/site.js';
import { test, expect } from '@playwright/test';

test('public notices are accessible before sign-in and cached for offline reading', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
    }
  });
  await page.locator('.auth-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await expect(page.getByRole('main')).toContainText('at least one month');
  await expect(page.getByRole('main')).toContainText('inactivity');
  for (const name of [
    'Telegram',
    'WhatsApp',
    'Meta',
    'Discord',
    'xAI',
    'OpenAI',
    'Google (Gemini)',
  ]) {
    await expect(page.getByRole('main')).toContainText(name);
  }
  await expect(page.getByRole('main')).toContainText('Nothing here excludes rights');
  await page
    .getByRole('navigation', { name: 'Legal pages' })
    .getByRole('link', { name: 'Privacy' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await expect(page.getByRole('main')).toContainText('not end-to-end encrypted');
  await expect(page.getByRole('main')).toContainText('xAI');
  for (const [name, policy] of [
    ['Telegram', 'https://telegram.org/privacy'],
    ['WhatsApp', 'https://www.whatsapp.com/legal/privacy-policy'],
    ['Discord', 'https://discord.com/privacy'],
    ['OpenAI', 'https://openai.com/policies/privacy-policy/'],
    ['Google (Gemini)', 'https://policies.google.com/privacy'],
  ] as const) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', policy);
  }
  await expect(page.getByRole('main')).toContainText(SUPPORT_EMAIL);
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
  await expect(page.locator('#registration-agreement-row')).toContainText(
    'and have read the Privacy notice',
  );
  await expect(agreement).not.toBeChecked();
  expect((await agreement.boundingBox())?.height).toBe(20);
  const spacing = await page.locator('#registration-agreement-row').evaluate((row) => {
    const checkbox = row.querySelector('input')!.getBoundingClientRect();
    const text = row.querySelector('span')!.getBoundingClientRect();
    const email = document.querySelector('#auth-email')!.getBoundingClientRect();
    const submit = document.querySelector('#email-auth-submit')!.getBoundingClientRect();
    return {
      alignedTop: checkbox.top - text.top,
      alignedLeft: checkbox.left - email.left,
      textGap: text.left - checkbox.right,
      before: checkbox.top - email.bottom,
      after: submit.top - text.bottom,
    };
  });
  expect(spacing.alignedTop).toBeCloseTo(0, 1);
  expect(spacing.alignedLeft).toBeCloseTo(0, 1);
  expect(spacing.textGap).toBe(12);
  expect(spacing.before).toBe(20);
  expect(spacing.after).toBe(20);
  await expect(agreement).toHaveAttribute('required', '');
  await page.locator('#auth-email').fill('consent@example.test');
  await page.getByRole('button', { name: 'Send verification email' }).click();
  expect(sends).toBe(0);
  expect(
    await agreement.evaluate((input) => (input as HTMLInputElement).validity.valueMissing),
  ).toBe(true);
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

for (const path of ['/privacy', '/terms']) {
  test(`worker replacement updates an open cached ${path} notice`, async ({ page }) => {
    await page.goto('/terms');
    await page.evaluate(async (path) => {
      const cache = await caches.open('daymerit-shell-prior');
      await cache.put(
        path,
        new Response('<main>Previous notice</main>', { headers: { 'Content-Type': 'text/html' } }),
      );
      await navigator.serviceWorker.register('/sw.js?legacy-forwarding=1');
      await navigator.serviceWorker.ready;
    }, path);
    await page.goto(path);
    await expect(page.getByRole('main')).toHaveText('Previous notice');
    // Trigger the browser's worker replacement without opening the app first.
    const reset = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    });
    await reset;
    await expect(page.getByRole('main')).toContainText(
      path === '/privacy' ? 'Discord' : 'bots and assistant connections',
    );
    await expect(page).toHaveURL(path);
  });
}
