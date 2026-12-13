import { DOCS_SITE_URL, SUPPORT_EMAIL } from '../../src/client/site.js';
import { SOURCE_URL, DEFAULT_PUBLIC_URL } from '../../src/shared/config.js';
import { test, expect } from '@playwright/test';

test('landing explains the product without account requests and adapts to the screen', async ({
  page,
}) => {
  const privateRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) {
      privateRequests.push(request.url());
    }
  });
  await page.goto('/landing');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'An activity calendar with your own scoring rules.',
  );
  await expect(page.locator('main')).toContainText('Telegram');
  await expect(
    page.getByRole('link', { name: 'Start using Daymerit', exact: true }),
  ).toHaveAttribute('href', '/');
  await expect(
    page.getByRole('link', { name: 'Read the privacy notice', exact: true }),
  ).toHaveAttribute('href', '/privacy');
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(privateRequests).toEqual([]);
  await expect(page.locator('picture img')).toBeVisible();
  expect(
    await page
      .locator('picture img')
      .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
  ).toBe(true);
});

test('short step clips load on demand and remain under six seconds', async ({ page }) => {
  const videoRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.mp4')) {
      videoRequests.push(request.url());
    }
  });
  await page.goto('/landing');
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  expect(videoRequests).toEqual([]);
  for (const name of ['Week chart', 'Activity details']) {
    await page.getByRole('button', { name, exact: true }).click();
    const video = page.locator('video');
    await expect(video).toHaveAttribute('tabindex', '-1');
    await page.getByRole('button', { name: 'Play this 5-second clip', exact: true }).click();
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState))
      .toBeGreaterThanOrEqual(2);
    expect(await video.evaluate((element: HTMLVideoElement) => element.duration)).toBeLessThan(6);
    expect(await video.evaluate((element: HTMLVideoElement) => element.duration)).toBeGreaterThan(
      3,
    );
    const replay = page.getByRole('button', { name: 'Replay this clip', exact: true });
    await expect(replay).toBeVisible({ timeout: 8000 });
    await expect(video).toHaveAttribute('tabindex', '-1');
    await replay.press('Enter');
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => element.paused))
      .toBe(false);
    await video.evaluate((element: HTMLVideoElement) => element.pause());
  }
});

test('English landing content and inline styling are available without JavaScript', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${baseURL}/landing`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Get started', exact: true })).toBeVisible();
    await expect(page.locator('#landing-styles')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('a warm landing page loads offline from its hard-cached shell and images', async ({
  page,
  context,
}) => {
  await page.goto('/landing');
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
  // The initial uncontrolled navigation installs only the index.
  // Exercise each asset through the controller before testing offline reuse.
  await page.reload();
  await page.locator('picture img').evaluate((image: HTMLImageElement) => image.decode());
  await context.setOffline(true);
  const response = await page.reload();
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Play this 5-second clip', exact: true }),
  ).toBeVisible();
  expect(
    await page
      .locator('picture img')
      .evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth)),
  ).toBeGreaterThan(0);
});

test('GitHub and app links are distinct from the landing links on public app pages', async ({
  page,
}) => {
  await page.goto('/landing');
  for (const logo of await page.getByRole('link', { name: 'Daymerit', exact: true }).all()) {
    await expect(logo).toHaveAttribute('href', '/');
  }
  await expect(page.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute(
    'href',
    SOURCE_URL,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${process.env.PUBLIC_URL || DEFAULT_PUBLIC_URL}/landing`,
  );
  await expect(page.getByRole('link', { name: 'Documentation', exact: true })).toHaveAttribute(
    'href',
    DOCS_SITE_URL,
  );
  await expect(page.getByRole('link', { name: 'Support', exact: true })).toHaveAttribute(
    'href',
    `mailto:${SUPPORT_EMAIL}`,
  );
  for (const route of ['/', '/connect', '/terms', '/privacy']) {
    await page.goto(route);
    await page.getByRole('link', { name: 'About Daymerit', exact: true }).click();
    await expect(page).toHaveURL(/\/landing$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});
