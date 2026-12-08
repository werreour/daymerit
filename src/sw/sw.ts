/// <reference lib="webworker" />
import { CACHE_PREFIX, STARTUP, cacheKey, optionalAsset } from '../shared/cache-policy.js';
declare const self: ServiceWorkerGlobalScope;
declare const BUILD_ID: string;
const name = CACHE_PREFIX + BUILD_ID;
self.addEventListener('install', (event) => {
  // Only an unregistered/clean browser may precache a generation. Browser
  // replacements wait without fetching while the hard cache is active.
  event.waitUntil(
    (async () => {
      if (self.registration.active) {
        // A legacy controller may be forwarding cache misses forever and never
        // checking versions. Take over without prefetching, then reset clients.
        await self.skipWaiting();
        return;
      }
      const responses = await Promise.all(
        STARTUP.map(async (path) => {
          // Cloudflare canonicalizes .html URLs. Fetch the canonical page directly;
          // keep stable cache aliases so all calendar routes share the same shell.
          const source =
            path === '/index.html' ? '/' : path.endsWith('.html') ? path.slice(0, -5) : path;
          const response = await fetch(source, { cache: 'no-store', credentials: 'omit' });
          if (!response.ok || response.redirected) throw Error('Incomplete app shell');
          return new Response(await response.arrayBuffer(), {
            status: response.status,
            headers: response.headers,
          });
        }),
      );
      try {
        const cache = await caches.open(name);
        await Promise.all(STARTUP.map((path, i) => cache.put(path, responses[i]!)));
        if (!self.registration.active) await self.skipWaiting();
      } catch (error) {
        await caches.delete(name);
        throw error;
      }
    })(),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      // Replacements have no shell yet. Send existing windows through the
      // unregister/clear flow; do not wait on a possibly broken old controller.
      if (!(await caches.has(name))) {
        const windows = await self.clients.matchAll({ type: 'window' });
        // Navigation waits for activation to finish. Awaiting it here would
        // deadlock the reset page behind this activation event.
        for (const client of windows)
          void resetWindow(client).catch(() => {
            /* A closed or already-navigating tab will recover on its next request. */
          });
        return;
      }
      await Promise.all(
        (await caches.keys())
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== name)
          .map((key) => caches.delete(key)),
      );
    })(),
  );
});
let versionCheck: Promise<boolean> | undefined;
async function changed(): Promise<boolean> {
  try {
    const response = await fetch('/version.json', {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const data: unknown = await response.json();
    return (
      !!data &&
      typeof data === 'object' &&
      'buildId' in data &&
      typeof data.buildId === 'string' &&
      data.buildId !== BUILD_ID
    );
  } catch {
    return false;
  }
}
async function resetWindow(client: WindowClient): Promise<boolean> {
  const current = new URL(client.url);
  if (current.origin !== self.location.origin || !cacheKey(current, true)) return false;
  return !!(await client.navigate(
    '/sw-update.html#next=' + encodeURIComponent(current.pathname + current.search + current.hash),
  ));
}
// A fast fingerprint response can arrive before Chromium exposes the newly
// navigating window through clients.get(). Wait for that window to commit;
// otherwise the update notification is silently lost on mobile/slow machines.
async function retireNavigation(event: FetchEvent): Promise<void> {
  const id = event.resultingClientId || event.clientId;
  const destination = new URL(event.request.url);
  for (let attempt = 0; attempt < 40; attempt++) {
    // Chromium can retire the resultingClientId while committing a navigation.
    // Recover the committed same-route window instead of losing the update.
    const direct = id ? await self.clients.get(id) : undefined;
    const client =
      direct ||
      (await self.clients.matchAll({ type: 'window' })).find((candidate) => {
        const current = new URL(candidate.url);
        return (
          current.origin === destination.origin &&
          current.pathname === destination.pathname &&
          current.search === destination.search
        );
      });
    if (client && 'navigate' in client && client.url.startsWith(self.location.origin + '/')) {
      const current = new URL(client.url);
      if (!cacheKey(current, true)) return;
      // A replacement navigation can wait for this fetch event to settle.
      // Starting it is enough: awaiting it inside waitUntil can deadlock the
      // original navigation and the updater behind each other in Chromium.
      void resetWindow(client as WindowClient).catch(() => {
        /* A superseded or closed tab recovers on its next navigation. */
      });
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
}
self.addEventListener('fetch', (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const navigation = request.mode === 'navigate',
    key = cacheKey(url, navigation);
  if (!key) return; // API, OAuth, MCP, webhook, media, update files and unknown routes stay network-only.
  event.respondWith(
    (async () => {
      const cache = await caches.open(name),
        hit = await cache.match(key);
      if (hit) {
        if (navigation) {
          const check = (versionCheck ??= changed());
          event.waitUntil(
            (async () => {
              try {
                if (!(await check)) return;
                await retireNavigation(event);
              } finally {
                if (versionCheck === check) versionCheck = undefined;
              }
            })(),
          );
        }
        return hit;
      }
      if (!optionalAsset(key)) {
        // Missing required files mean this generation is incomplete. Never repair
        // it from the network: unregister and clear everything before refetching.
        event.waitUntil(retireNavigation(event));
        return new Response(
          navigation
            ? '<!doctype html><html><head><title>Updating Daymerit</title></head><body></body></html>'
            : 'App cache is incomplete. Updating.',
          {
            status: navigation ? 200 : 503,
            headers: {
              'Content-Type': navigation ? 'text/html' : 'text/plain',
              'Cache-Control': 'no-store',
            },
          },
        );
      }
      // Optional content-addressed modules are downloaded once, when first used.
      const response = await fetch(request, { cache: 'no-store' });
      if (response.ok && !response.redirected) event.waitUntil(cache.put(key, response.clone()));
      return response;
    })(),
  );
});
