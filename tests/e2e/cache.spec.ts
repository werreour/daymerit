import { test, expect } from '@playwright/test';
test('static shell is cached, private requests always use the network, reset preserves the route', async ({
  page,
  context,
}) => {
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
  const keys = await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names.find((name) => name.startsWith('daymerit-shell-'))!);
    return (await cache.keys()).map((request) => new URL(request.url).pathname).sort();
  });
  expect(keys).toEqual(
    [
      '/app.js',
      '/connect-page.js',
      '/connect.html',
      '/index.html',
      '/terms.html',
      '/privacy.html',
      '/styles.css',
    ].sort(),
  );
  const navigation = await page.reload();
  expect(navigation?.fromServiceWorker()).toBe(true);
  for (const asset of ['/app.js', '/styles.css', '/connect-page.js']) {
    const responsePromise = page.waitForResponse(
      (response) => new URL(response.url()).pathname === asset,
    );
    await page.evaluate((path) => fetch(path), asset);
    expect((await responsePromise).fromServiceWorker()).toBe(true);
  }
  const profile = page.waitForResponse((response) => response.url().endsWith('/api/profile'));
  await page.evaluate(() => fetch('/api/profile'));
  expect((await profile).fromServiceWorker()).toBe(false);
  let checks = 0;
  await context.route('**/version.json', async (route) => {
    checks++;
    await route.fulfill({ json: { buildId: 'new-test-generation' } });
  });
  const updatePage = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
  await page.goto('/?month=2026-12#settings');
  expect((await updatePage).fromServiceWorker()).toBe(false);
  await expect.poll(() => checks).toBeGreaterThan(0);
  // The reset page loads directly from the network and returns to the same route.
  await expect(page).toHaveURL(/\/\?month=2026-12#settings$/);
  await expect
    .poll(() => page.evaluate(() => new URL(location.href).searchParams.has('__dm_bust')))
    .toBe(false);
  await context.unroute('**/version.json');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
  });
  await context.setOffline(true);
  const offline = await page.reload();
  expect(offline?.fromServiceWorker()).toBe(true);
  expect(
    await page.evaluate(() =>
      fetch('/api/profile').then(
        () => false,
        () => true,
      ),
    ),
  ).toBe(true);
  await context.setOffline(false);
  await page.goto('/?reset-sw=1#settings');
  await expect(page).toHaveURL(/\/#settings$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
  });
});
