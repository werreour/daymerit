import { PUBLIC_ASSETS } from '../../src/shared/assets.js';
import { test, expect } from '@playwright/test';
for (const missingClient of [false, true]) {
  test(`static shell is cached, private requests always use the network, reset preserves the route (missing client: ${
    missingClient
  })`, async ({ page, context }) => {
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
    if (missingClient) {
      // Fault-inject the lookup after installation without changing the worker's
      // script bytes (which would itself start a competing update lifecycle).
      const worker = context.serviceWorkers()[0];
      if (!worker) {
        throw Error('Missing active service worker');
      }
      await worker.evaluate(
        "Object.defineProperty(self.clients, 'get', {value: async () => undefined})",
      );
    }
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
        ...PUBLIC_ASSETS,
      ].sort(),
    );
    const workerDownloads: string[] = [];
    const observe = (request: import('@playwright/test').Request) => {
      if (request.serviceWorker()) {
        workerDownloads.push(new URL(request.url()).pathname);
      }
    };
    context.on('request', observe);
    const navigation = await page.reload();
    expect(navigation?.fromServiceWorker()).toBe(true);
    // Playwright suppresses favicon.ico response events; verify that icon offline below.
    for (const asset of ['/app.js', '/connect-page.js', ...PUBLIC_ASSETS].filter(
      (path) => path !== '/favicon.ico',
    )) {
      const responsePromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === asset,
      );
      await page.evaluate((path) => fetch(path), asset);
      expect((await responsePromise).fromServiceWorker()).toBe(true);
    }
    const profile = page.waitForResponse((response) => response.url().endsWith('/api/profile'));
    await page.evaluate(() => fetch('/api/profile'));
    expect((await profile).fromServiceWorker()).toBe(false);
    expect(workerDownloads.filter((path) => path !== '/version.json' && path !== '/sw.js')).toEqual(
      [],
    );
    context.off('request', observe);
    let checks = 0;
    await context.route('**/version.json', async (route) => {
      checks++;
      await route.fulfill({ json: { buildId: 'new-test-generation' } });
    });
    const updatePage = page.waitForResponse((response) =>
      response.url().endsWith('/sw-update.html'),
    );
    await page.goto('/?month=2026-12#settings', { waitUntil: 'commit' }).catch((error: unknown) => {
      // The expected reset can supersede this navigation before it commits. The
      // updater response and final route assertions below still prove recovery.
      if (!(error instanceof Error) || !error.message.includes('ERR_ABORTED')) {
        throw error;
      }
    });
    expect((await updatePage).fromServiceWorker()).toBe(false);
    await expect.poll(() => checks).toBeGreaterThan(0);
    // The new deployment is now stable. Do not keep advertising an impossible
    // fingerprint while the replacement worker installs and claims the page.
    await context.unroute('**/version.json');
    // The reset page loads directly from the network and returns to the same route.
    await expect(page).toHaveURL(/\/\?month=2026-12#settings$/);
    await expect
      .poll(() => page.evaluate(() => new URL(location.href).searchParams.has('__dm_bust')))
      .toBe(false);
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
    await context.setOffline(true);
    const offline = await page.reload();
    expect(offline?.fromServiceWorker()).toBe(true);
    const favicon = await page.evaluate(async () => {
      const response = await fetch('/favicon.ico');
      return {
        status: response.status,
        signature: Array.from(new Uint8Array(await response.arrayBuffer()).slice(0, 4)),
      };
    });
    expect(favicon).toEqual({ status: 200, signature: [0, 0, 1, 0] });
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
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
            once: true,
          }),
        );
      }
    });
  });
}

test('browser worker updates do not prefetch or replace the hard-cached generation', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const downloads: string[] = [];
  context.on('request', (request) => {
    if (request.serviceWorker()) {
      downloads.push(new URL(request.url()).pathname);
    }
  });
  const result = await page.evaluate(async () => {
    const before = (await navigator.serviceWorker.ready).active!.scriptURL;
    try {
      const candidate = await navigator.serviceWorker.register('/sw.js?replacement=1', {
        updateViaCache: 'none',
      });
      const worker = candidate.installing;
      if (worker) {
        await new Promise<void>((resolve) => {
          if (worker.state === 'redundant' || worker.state === 'activated') {
            return resolve();
          }
          worker.addEventListener('statechange', () => {
            if (worker.state === 'redundant' || worker.state === 'activated') {
              resolve();
            }
          });
        });
      }
    } catch {
      /* A browser may reject an update if another lifecycle operation supersedes it. */
    }
    const current = await navigator.serviceWorker.getRegistration();
    return { before, after: current?.active?.scriptURL, waiting: !!current?.waiting };
  });
  expect(result.after).not.toBe(result.before);
  expect(result.after).toContain('replacement=1');
  expect(result.waiting).toBe(false);
  expect(downloads.filter((path) => path !== '/sw.js')).toEqual([]);
  const html = await page.reload();
  expect(html?.fromServiceWorker()).toBe(true);
});

for (const missingClient of [false, true]) {
  test(`an incomplete hard cache resets before downloading replacement app files (missing client: ${missingClient})`, async ({
    page,
    context,
  }) => {
    await page.goto('/?month=2026-12#settings');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
      await (await caches.open(name)).delete('/app.js');
    });
    if (missingClient) {
      const worker = context.serviceWorkers()[0];
      if (!worker) {
        throw Error('Missing active service worker');
      }
      await worker.evaluate(
        "Object.defineProperty(self.clients, 'get', {value: async () => undefined})",
      );
    }
    const requests: string[] = [];
    const prematureDownloads: string[] = [];
    let resetStarted = false;
    context.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      requests.push(path);
      if (path === '/sw-update.html') {
        resetStarted = true;
      }
      if (!resetStarted && request.serviceWorker() && ['/app.js', '/'].includes(path)) {
        prematureDownloads.push(path);
      }
    });
    const reset = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
    await page.reload();
    await reset;
    await expect(page).toHaveURL(/\/\?month=2026-12#settings$/);
    await expect(page.locator('html')).not.toHaveAttribute('data-booting');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const resetIndex = requests.indexOf('/sw-update.html');
    expect(resetIndex).toBeGreaterThanOrEqual(0);
    expect(prematureDownloads).toEqual([]);
    // The missing script is initially requested by the page and rejected by the SW;
    // actual worker-originated downloads must only happen after the reset document.
    expect(requests.slice(0, resetIndex).filter((path) => path === '/')).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  });
}

for (const missing of ['/index.html', '/app.js']) {
  test(`incomplete cache preserves email verification fragments (${missing})`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (path) => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
            once: true,
          }),
        );
      }
      const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
      await (await caches.open(name)).delete(path);
    }, missing);
    await page.route('**/api/auth/email/inspect', (route) =>
      route.fulfill({ json: { purpose: 'reset', settingPassword: true, salt: '01'.repeat(16) } }),
    );
    // Chromium can retain a navigation fragment in Request.url, in which case
    // the private email document bypasses caching directly. Missing app.js
    // always exercises recovery through the committed email-link window.
    const reset =
      missing === '/app.js'
        ? page.waitForResponse((response) => response.url().endsWith('/sw-update.html'))
        : Promise.resolve();
    await page.goto(`/?month=2026-12#email=${'v'.repeat(43)}`);
    await reset;
    await expect(page.getByRole('button', { name: 'Save password', exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#email=${'v'.repeat(43)}$`));
    await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  });
}

for (const query of ['oauth', 'reset-sw']) {
  test(`incomplete cache recovers a private ${query} navigation`, async ({ page }) => {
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
      const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
      await (await caches.open(name)).delete('/app.js');
    });
    const target = new URL('/?month=2026-12', page.url());
    target.searchParams.set(query, query === 'oauth' ? JSON.stringify({ client_id: 'demo' }) : '1');
    const reset = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
    await page.goto(target.href);
    await reset;
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-booting');
    const current = new URL(page.url());
    expect(current.searchParams.has('reset-sw')).toBe(false);
    expect(current.searchParams.has('oauth')).toBe(query === 'oauth');
    expect(current.searchParams.get('month')).toBe('2026-12');
  });
}

for (const authenticated of [false, true]) {
  test(`legacy forwarding migration stops shell downloads (signed in: ${authenticated})`, async ({
    page,
    context,
  }) => {
    if (authenticated) {
      await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
    }
    const readyScreen = authenticated
      ? page.locator('#calendar-screen')
      : page.getByRole('button', { name: 'Sign in', exact: true });
    // Public static notice has no application script that could register the current worker.
    await page.goto('/terms');
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js?legacy-forwarding=1');
      await navigator.serviceWorker.ready;
    });
    const reset = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
    await page.goto('/?month=2026-12#settings');
    await reset;
    await expect(readyScreen).toBeVisible();
    await expect(page).toHaveURL(/\/\?month=2026-12#settings$/);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    });
    const downloads: string[] = [];
    context.on('request', (request) => {
      if (request.serviceWorker() && ['/', '/app.js'].includes(new URL(request.url()).pathname)) {
        downloads.push(new URL(request.url()).pathname);
      }
    });
    await page.reload();
    await expect(readyScreen).toBeVisible();
    expect(downloads).toEqual([]);
  });
}

test('cache registration and reset cleanup do not wait for reveal animation', async ({ page }) => {
  await page.addInitScript(() => {
    // Simulate frames paused by a background tab or a cross-document transition.
    window.requestAnimationFrame = () => 0;
  });
  await page.goto('/?__dm_bust=animation-paused');
  await expect
    .poll(() => page.evaluate(() => new URL(location.href).searchParams.has('__dm_bust')))
    .toBe(false);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect(page.locator('html')).toHaveAttribute('data-booting');
});
