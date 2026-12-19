import { STATS } from './support/origins.js';
import { PUBLIC_ASSETS } from '../../src/shared/assets.js';
import { test, expect } from '@playwright/test';
import { deferred } from './support/api.js';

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
        "const original = self.clients.matchAll.bind(self.clients); Object.defineProperty(self.clients, 'matchAll', {value: async (options) => (await original(options)).map(client => new Proxy(client, {get(target, property) { if (property === 'id') { return 'retired-client'; } const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value; }}))})",
      );
    }
    const keys = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find((name) => name.startsWith('daymerit-shell-'))!);
      return (await cache.keys()).map((request) => new URL(request.url).pathname).sort();
    });
    expect(keys).toEqual(['/index.html']);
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
    for (const asset of ['/app.js', ...PUBLIC_ASSETS].filter((path) => path !== '/favicon.ico')) {
      const responsePromise = page.waitForResponse(
        (response) => new URL(response.url()).pathname === asset,
      );
      await page.evaluate((path) => fetch(path), asset);
      expect((await responsePromise).fromServiceWorker()).toBe(true);
    }
    const profile = page.waitForResponse((response) => response.url().endsWith('/api/profile'));
    await page.evaluate(() => fetch('/api/profile'));
    expect((await profile).fromServiceWorker()).toBe(false);
    expect(workerDownloads).toContain('/app.js');
    expect(workerDownloads).not.toContain('/version.json');
    workerDownloads.length = 0;
    await page.reload();
    await page.evaluate(() => fetch('/app.js'));
    expect(workerDownloads.filter((path) => path !== '/sw.js')).toEqual([]);
    context.off('request', observe);
    let checks = 0;
    await context.route('**/version.json', async (route) => {
      checks++;
      if (checks > 1) {
        await route.continue();
        return;
      }
      await route.fulfill({ json: { buildId: '0'.repeat(64) } });
    });
    const updatePage = page.waitForResponse((response) =>
      response.url().endsWith('/sw-update.html'),
    );
    await page.goto('/?month=2026-12#settings');
    await expect(page.locator('html')).not.toHaveAttribute('data-booting');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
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
    await page.evaluate(() => fetch('/favicon.ico'));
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
    await page.evaluate(() => caches.open('daymerit-shell-stale'));
    await page.goto('/?reset-sw=1#settings');
    await expect(page).toHaveURL(/\/#settings$/);
    await expect(page.locator('html')).not.toHaveAttribute('data-booting');
    expect(await page.evaluate(() => caches.has('daymerit-shell-stale'))).toBe(false);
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
      await (await caches.open(name)).delete('/index.html');
    });
    if (missingClient) {
      const worker = context.serviceWorkers()[0];
      if (!worker) {
        throw Error('Missing active service worker');
      }
      await worker.evaluate(
        "const original = self.clients.matchAll.bind(self.clients); Object.defineProperty(self.clients, 'matchAll', {value: async (options) => (await original(options)).map(client => new Proxy(client, {get(target, property) { if (property === 'id') { return 'retired-client'; } const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value; }}))})",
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
    // The missing index is rejected by the SW;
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
      route.fulfill({
        json: { purpose: 'reset', language: 'en', settingPassword: true, salt: '01'.repeat(16) },
      }),
    );
    await page.goto(`/?month=2026-12#email=${'v'.repeat(43)}`);
    await expect(page.getByRole('button', { name: 'Save password', exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/#email=/);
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
      await (await caches.open(name)).delete('/index.html');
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
    // Version document has no application script that could register the current worker.
    await page.goto('/version.json');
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

test('a stale reset parameter is cleaned without triggering a reset or waiting for the reveal animation', async ({
  page,
}) => {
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
  const script = await page.evaluate(
    async () => (await navigator.serviceWorker.ready).active?.scriptURL,
  );
  expect(script).toBe(new URL('/sw.js', page.url()).href);
  await expect(page.locator('html')).toHaveAttribute('data-booting');
});

for (const retainedRegistration of [false, true]) {
  test(`hard reset with another controlled tab stays cached (retained registration: ${retainedRegistration})`, async ({
    page,
    context,
  }) => {
    if (retainedRegistration) {
      // Model unregister resolving before another client's registration is retired.
      await page.addInitScript(() => {
        ServiceWorkerRegistration.prototype.unregister = async () => true;
      });
    }
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const background = await context.newPage();
    await background.goto('/version.json');
    await expect
      .poll(() => background.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
    await page.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
      await (await caches.open(name)).delete('/index.html');
    });
    const firstReset = page.waitForResponse((response) =>
      response.url().includes('/sw-update.html'),
    );
    await page.reload();
    await firstReset;
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'));
          return name ? Boolean(await (await caches.open(name)).match('/app.js')) : false;
        }),
      )
      .toBe(true);
    const resets: string[] = [];
    const downloads: string[] = [];
    context.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path === '/sw-update.html') {
        resets.push(path);
      }
      if (path === '/sw.js' || (request.serviceWorker() && ['/', '/app.js'].includes(path))) {
        downloads.push(path);
      }
    });
    const installedScript = await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration('/'))?.active?.scriptURL,
    );
    for (let reload = 0; reload < 3; reload++) {
      const appScript = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/app.js',
      );
      const response = await page.reload();
      expect((await appScript).fromServiceWorker()).toBe(true);
      expect(
        await page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration('/'))?.active?.scriptURL,
        ),
      ).toBe(installedScript);
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      expect(response?.fromServiceWorker()).toBe(true);
    }
    expect(resets).toEqual([]);
    expect(downloads).toEqual([]);
    await background.close();
  });
}

test('updater assets and another tab can load during worker replacement', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const second = await context.newPage();
  await second.goto('/version.json');
  const installing = deferred();
  const resume = deferred();
  await context.route('**/', async (route) => {
    if (route.request().serviceWorker()) {
      installing.resolve();
      await resume.promise;
    }
    await route.continue();
  });
  const destination = '/?lang=en#resume';
  const next = encodeURIComponent('/?reset-sw=1&lang=en#resume');
  await page.goto(`/sw-update.html#next=${next}`);
  await installing.promise;
  try {
    // Headless Chromium can skip favicon requests. Exercise the actual recovery
    // links while the old worker controls the page and its cache is gone.
    const links = await page
      .locator('link[rel~=icon],link[rel=apple-touch-icon],link[rel=manifest]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')!));
    expect(links.map((link) => new URL(link, page.url()).pathname)).toEqual(
      expect.arrayContaining(['/favicon.svg', '/site.webmanifest']),
    );
    const assets = await page.evaluate(
      async (links) =>
        Promise.all(
          links.map(
            async (link) => (await fetch(link, { signal: AbortSignal.timeout(3000) })).status,
          ),
        ),
      links,
    );
    expect(assets).toEqual(links.map(() => 200));
    // A cold navigation in a different tab must reach recovery even while
    // the first tab is waiting for the replacement to install.
    await Promise.all([
      second.waitForRequest('**/sw-update.html', { timeout: 5000 }),
      second.goto('/connections/mcp/grok', { waitUntil: 'commit', timeout: 5000 }),
    ]);
  } finally {
    resume.resolve();
  }
  await expect(page).toHaveURL(destination);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(second).toHaveURL('/connections/mcp/grok');
  await expect(second.locator('#auth-email')).toBeVisible();
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
});

test('failed replacement installation stays on the updater and a retry recovers', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    ServiceWorkerRegistration.prototype.unregister = async () => true;
  });
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
    await (await caches.open(name)).delete('/index.html');
  });
  await context.route('**/', async (route) => {
    if (route.request().serviceWorker()) {
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText(
    'Could not update. Check your connection, then reload this page.',
  );
  await expect(page).toHaveURL(/\/sw-update\.html/);
  expect(await page.evaluate(() => caches.has('daymerit-reset-pending'))).toBe(false);
  await context.unroute('**/');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const warm = await page.reload();
  expect(warm?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('simultaneous updater tabs share one completed reset', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const second = await context.newPage();
  await second.goto('/version.json');
  await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
    await (await caches.open(name)).delete('/index.html');
  });
  const scripts: string[] = [];
  context.on('request', (request) => {
    if (new URL(request.url()).pathname === '/sw.js') {
      scripts.push(request.url());
    }
  });
  await Promise.all([
    page.goto('/sw-update.html#next=%2F'),
    second.goto('/sw-update.html#next=%2Fconnections%2Fmcp%2Fclaude'),
  ]);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(second).toHaveURL('/connections/mcp/claude');
  await expect(second.locator('#auth-email')).toBeVisible();
  expect(scripts.filter((url) => new URL(url).searchParams.has('reset'))).toHaveLength(1);
  const warm = await page.reload();
  expect(warm?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('a tab closed during reset leaves a recoverable marker', async ({ page }) => {
  await page.goto('/version.json');
  await page.evaluate(async () => {
    const marker = await caches.open('daymerit-reset-pending');
    await marker.put('/shell-reset', new Response(crypto.randomUUID()));
  });
  const recovery = page.waitForRequest('**/sw-update.html');
  await page.goto('/?lang=en#resume');
  await recovery;
  await expect(page).toHaveURL(/\/\?lang=en#resume$/);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  expect(await page.evaluate(() => caches.has('daymerit-reset-pending'))).toBe(false);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
});

test('a normal tab cannot replace the worker while another tab installs a reset', async ({
  page,
  context,
}) => {
  // Start without an active worker, as after a completed unregister in another tab.
  await page.goto('/version.json');
  let release = () => {};
  let markInstalling = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const installing = new Promise<void>((resolve) => {
    markInstalling = resolve;
  });
  await context.route('**/', async (route) => {
    if (route.request().serviceWorker()) {
      markInstalling();
      await held;
    }
    await route.continue();
  });
  await page.goto('/sw-update.html#next=%2F');
  await installing;
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  release();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect
    .poll(() => second.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  const warm = await second.reload();
  expect(warm?.fromServiceWorker()).toBe(true);
  await expect(second.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('concurrent misses share a download and a late response cannot recreate a retired cache', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  let downloads = 0;
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await context.route('**/app.js', async (route) => {
    downloads++;
    await gate;
    await route.continue();
  });
  const result = page.evaluate(() =>
    Promise.all(Array.from({ length: 5 }, async () => (await fetch('/app.js')).status)),
  );
  await expect.poll(() => downloads).toBe(1);
  const old = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('daymerit-shell-'))!;
    await caches.delete(name);
    return name;
  });
  unblock();
  expect(await result).toEqual([200, 200, 200, 200, 200]);
  expect(downloads).toBe(1);
  expect(await page.evaluate((name) => caches.has(name), old)).toBe(false);
});

test('a different generation of a script never enters the shell', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.route('**/app.js', (route) => route.fulfill({ body: 'wrong generation' }));
  const recovery = page.waitForRequest('**/sw-update.html');
  const response = page.waitForResponse(
    (response) => response.fromServiceWorker() && response.url().endsWith('/app.js'),
  );
  await page.evaluate(() => {
    void fetch('/app.js');
  });
  expect((await response).status()).toBe(503);
  await recovery;
  await expect(page.locator('p')).toContainText('Could not update.');
  expect(await page.evaluate(async () => !!(await caches.match('/app.js')))).toBe(false);
  await context.unroute('**/app.js');
  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('#auth-heading')).toBeVisible();
});

test('standalone stats stays independent of the app service worker', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const errors: string[] = [];
  page.on('response', (response) => {
    if (response.status() === 503) {
      errors.push(new URL(response.url()).pathname);
    }
  });
  const documentResponse = await page.goto(`${STATS}/?days=30&theme=dark`);
  expect(documentResponse?.fromServiceWorker()).toBe(false);
  const responses = await page.evaluate(async () => {
    const urls = [
      ...document.querySelectorAll<HTMLLinkElement>(
        'link[rel~=icon],link[rel=apple-touch-icon],link[rel=manifest]',
      ),
    ].map((link) => link.href);
    const theme = document.querySelector<HTMLScriptElement>('script[src^="/theme.js"]')!;
    return Promise.all(
      [...urls, theme.src].map(async (url) => [new URL(url).pathname, (await fetch(url)).status]),
    );
  });
  expect(responses).toEqual(
    expect.arrayContaining([
      ['/theme.js', 200],
      ['/site.webmanifest', 200],
      ['/favicon.svg', 200],
    ]),
  );
  await expect
    .poll(() => page.locator('header img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page).toHaveURL(`${STATS}/?days=30&theme=dark`);
  expect(
    await page.evaluate(async () =>
      (await caches.keys()).some((key) => key.startsWith('daymerit-shell-')),
    ),
  ).toBe(false);
});

test('shell recovery for a retired page returns to the current app', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.goto('/sw-update.html#next=%2Fprivacy');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true }).first()).toBeVisible();
});

test('a failed update drops the pending email link from the current history entry', async ({
  page,
  context,
}) => {
  await context.route('**/version.json', (route) => route.fulfill({ status: 503 }));
  const next = encodeURIComponent(`/#change=${crypto.randomUUID()}.${'a'.repeat(43)}`);
  await page.goto(`/sw-update.html#next=${next}`);
  await expect(page.locator('p')).toContainText('Could not update.');
  expect(new URL(page.url()).hash).toBe('');
});
