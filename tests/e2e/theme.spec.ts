import { INFO, test, expect } from './support/origins.js';
import { type Page } from '@playwright/test';
import type { Theme } from '../../src/shared/theme.js';
import { accountHeader, deferred, makeProfile, mockBaseRoutes } from './support/api.js';

async function expectTheme(page: Page, mode: Theme, scheme: Exclude<Theme, 'system'>) {
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', mode);
  await expect(root).toHaveCSS('color-scheme', scheme);
  await expect(page.locator('html.dark')).toHaveCount(scheme === 'dark' ? 1 : 0);
}

function option(page: Page, value: Theme) {
  return page.locator(`#settings-theme input[name="theme"][value="${value}"]`);
}

test('a manual theme persists across the site and overrides system changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${INFO}/`);
  const toggle = page.locator('#theme');
  await expectTheme(page, 'system', 'dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ colorScheme: 'light' });
  await expectTheme(page, 'system', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();
  await expectTheme(page, 'dark', 'dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  for (const path of [`${INFO}/terms`, `${INFO}/privacy`, `${INFO}/`]) {
    await page.goto(path);
    await expectTheme(page, 'dark', 'dark');
  }
  await toggle.click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expectTheme(page, 'light', 'light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('a public tab cannot override the signed-in profile theme', async ({ page, context }) => {
  const profile = makeProfile({ id: 'tab-owner', theme: 'dark' });
  await mockBaseRoutes(page, () => profile);
  await page.goto('/settings');
  await expect(option(page, 'dark')).toBeChecked();
  const landing = await context.newPage();
  await landing.goto(`${INFO}/?theme=dark`);
  await expectTheme(landing, 'dark', 'dark');
  await landing.locator('#theme').click();
  await expectTheme(landing, 'light', 'light');
  await expectTheme(page, 'dark', 'dark');
  await expect(option(page, 'dark')).toBeChecked();
});

test('theme previews are temporary and independent of language', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(`${INFO}/?theme=dark&lang=ja`);
  await expectTheme(page, 'dark', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await page.locator('header summary').click();
  await page.locator('button[lang="es"]').click();
  await expect(page).toHaveURL(/[?&]theme=dark/);
  await expectTheme(page, 'dark', 'dark');
  await page.goto(`${INFO}/`);
  await expectTheme(page, 'system', 'light');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.locator('#theme').click();
  await page.goto(`${INFO}/?theme=invalid`);
  await expectTheme(page, 'dark', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('a preview can be saved directly from Settings without changing the language', async ({
  page,
}) => {
  const profile = makeProfile({ id: 'preview-owner', theme: 'light' });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: (route) => route.fulfill({ json: { ...profile, theme: 'dark' } }),
  });
  await page.goto('/month/2026-12?lang=fr&theme=dark#notes');
  await expect(page.locator('#settings-trigger')).toBeVisible();
  await expect(page.locator('header [data-switch]')).toHaveCount(0);
  await page.locator('#settings-trigger').click();
  await expect(page).toHaveURL(/\/settings\?lang=fr&theme=dark#notes$/);
  await expect(option(page, 'dark')).toBeChecked();
  const request = page.waitForRequest(
    (req) => req.method() === 'PATCH' && req.url().endsWith('/api/profile'),
  );
  await option(page, 'dark').locator('..').click();
  expect((await request).postDataJSON()).toEqual({ theme: 'dark' });
  await expect(page).toHaveURL(/\/settings\?lang=fr#notes$/);
  await expect(option(page, 'light')).toBeEnabled();
  await expectTheme(page, 'dark', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
});

test('Settings saves only the current account’s theme and restores it in another browser', async ({
  page,
  browser,
}) => {
  let profile = makeProfile({
    id: 'theme-owner',
    language: 'fr',
    theme: 'system',
    target: { period: 'day', points: 37, usesDefaultTarget: false },
  });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      profile = { ...profile, theme: 'dark' };
      await route.fulfill({ json: profile });
    },
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings');
  await expect(page.locator('[data-shown="true"] > #settings-dialog')).toBeVisible();
  await expect(option(page, 'system')).toBeChecked();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/profile'),
  );
  await option(page, 'system').press('ArrowLeft');
  const response = await saved;
  expect(response.request().headers()[accountHeader]).toBe(profile.id);
  expect(response.request().postDataJSON()).toEqual({ theme: 'dark' });
  await expect(option(page, 'dark')).toBeChecked();
  await expect(option(page, 'light')).toBeEnabled();
  await expect(option(page, 'dark')).toBeFocused();
  await expectTheme(page, 'dark', 'dark');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#target-summary')).toContainText('37');

  const other = await browser.newContext({ colorScheme: 'light' });
  try {
    const fresh = await other.newPage();
    await mockBaseRoutes(fresh, () => profile);
    await fresh.goto(page.url());
    await expect(option(fresh, 'dark')).toBeChecked();
    await expectTheme(fresh, 'dark', 'dark');
  } finally {
    await other.close();
  }
});

test('a failed save rolls the optimistic theme back in Settings and on the landing', async ({
  page,
}) => {
  const profile = makeProfile({ id: 'theme-retry', theme: 'light' });
  const gate = deferred();
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      await gate.promise;
      await route.fulfill({ status: 500, json: { error: 'Could not save.' } });
    },
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings');
  await expect(option(page, 'light')).toBeChecked();
  await expectTheme(page, 'light', 'light');
  try {
    await option(page, 'dark').locator('..').click();
    await expectTheme(page, 'dark', 'dark');
    await expect(option(page, 'dark')).toBeChecked();
  } finally {
    gate.resolve();
  }
  await expect(page.locator('#settings-theme [role="alert"]')).toBeVisible();
  await expect(page.locator('[data-switch] [role="alert"]')).toHaveCount(0);
  await expectTheme(page, 'light', 'light');
  await expect(option(page, 'light')).toBeChecked();
  await expect(option(page, 'dark')).toBeEnabled();
  await page.locator('.settings-legal').getByRole('link', { name: 'About Daymerit' }).click();
  await expectTheme(page, 'light', 'light');
});

test('a failed save preserves a theme preview and returns focus on dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.emulateMedia({ colorScheme: 'light' });
  const profile = makeProfile({ id: 'preview-retry' });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: (route) => route.fulfill({ status: 500, json: { error: 'Could not save.' } }),
  });
  await page.goto('/connections/mcp?theme=dark');
  const toggle = page.locator('#connect-theme');
  await toggle.click();
  const close = page.locator('[data-switch="connect"] [role="alert"] button');
  await expect(close).toBeVisible();
  await expectTheme(page, 'dark', 'dark');
  await expect(page).toHaveURL(/[?&]theme=dark/);
  await close.press('Enter');
  await expect(toggle).toBeFocused();
  await page.reload();
  await expectTheme(page, 'dark', 'dark');
});

test('Settings opens on the saved theme and switches the entire palette in one paint', async ({
  page,
}) => {
  const profile = makeProfile({ id: 'appearance', theme: 'light' });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      await route.fulfill({ json: { ...profile, theme: 'dark' } });
    },
  });
  await page.goto('/');
  await expectTheme(page, 'light', 'light');
  const transitions = await page.evaluate(async () => {
    const started: string[] = [];
    document.addEventListener('transitionrun', (event) => {
      if (event.target instanceof Element && event.target.closest('#settings-theme')) {
        started.push(event.propertyName);
      }
    });
    document.querySelector<HTMLElement>('#settings-trigger')?.click();
    for (let i = 0; i < 5; i += 1) {
      await new Promise(requestAnimationFrame);
    }
    return started;
  });
  await expect(option(page, 'light')).toBeChecked();
  expect(transitions).not.toContain('transform');
  const colors = await option(page, 'dark').evaluate(async (el) => {
    if (!(el instanceof HTMLInputElement)) {
      throw new Error('Missing theme input');
    }
    el.click();
    await new Promise(requestAnimationFrame);
    const row = document.querySelector('#settings-connections-link');
    if (!row?.parentElement) {
      throw new Error('Missing Settings group');
    }
    return [
      getComputedStyle(row).backgroundColor,
      getComputedStyle(row.parentElement).backgroundColor,
    ];
  });
  await expectTheme(page, 'dark', 'dark');
  expect(colors[0]).toBe(colors[1]);
});
