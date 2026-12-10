/// <reference lib="webworker" />
import {
  CACHE_PREFIX,
  RESET_CACHE,
  RESET_KEY,
  SHELL_STATUS,
  STARTUP,
  cacheKey,
  canonicalPagePath,
  optionalAsset,
  isShellPage,
} from '../shared/cache-policy.js';
declare const self: ServiceWorkerGlobalScope;
declare const BUILD_ID: string;
const name = CACHE_PREFIX + BUILD_ID;
self.addEventListener('message', (event) => {
  if (event.data === SHELL_STATUS) {
    event.ports[0]?.postMessage({ type: SHELL_STATUS, buildId: BUILD_ID });
  }
});
self.addEventListener('install', (event) => {
  // Only an unregistered/clean browser may precache a generation. Browser
  // replacements wait without fetching while the hard cache is active.
  event.waitUntil(
    (async () => {
      const marker = await caches.match(RESET_KEY, { cacheName: RESET_CACHE });
      const resetId = new URL(self.location.href).searchParams.get('reset');
      const markerValue = marker ? await marker.text() : null;
      const resetAuthorized = Boolean(resetId && markerValue === resetId);
      if (self.registration.active && !resetAuthorized) {
        // A legacy controller may be forwarding cache misses forever and never
        // checking versions. Take over without prefetching, then reset clients.
        await self.skipWaiting();
        return;
      }
      const responses = await Promise.all(
        STARTUP.map(async (path) => {
          // Cloudflare canonicalizes .html URLs. Fetch the canonical page directly;
          // keep stable cache aliases so all calendar routes share the same shell.
          const source = canonicalPagePath(path) ?? path;
          const response = await fetch(source, { cache: 'no-store', credentials: 'omit' });
          if (!response.ok || response.redirected) {
            throw Error('Incomplete app shell');
          }
          return new Response(await response.arrayBuffer(), {
            status: response.status,
            headers: response.headers,
          });
        }),
      );
      try {
        const cache = await caches.open(name);
        await Promise.all(STARTUP.map((path, i) => cache.put(path, responses[i]!)));
        await caches.delete(RESET_CACHE);
        await self.skipWaiting();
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
      const shellReady = await caches.has(name);
      await self.clients.claim();
      // Replacements have no shell yet. Send existing windows through the
      // unregister/clear flow; do not wait on a possibly broken old controller.
      if (!shellReady) {
        const windows = await self.clients.matchAll({ type: 'window' });
        // Navigation waits for activation to finish. Awaiting it here would
        // deadlock the reset page behind this activation event.
        for (const client of windows) {
          void resetWindow(client).catch(() => {
            /* A closed or already-navigating tab will recover on its next request. */
          });
        }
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
    if (!response.ok) {
      return false;
    }
    const data: unknown = await response.json();
    return (
      !!data &&
      typeof data === 'object' &&
      'buildId' in data &&
      typeof data.buildId === 'string' &&
      /^[a-f0-9]{64}$/.test(data.buildId) &&
      data.buildId !== BUILD_ID
    );
  } catch {
    return false;
  }
}
function resettableWindow(client: Client): boolean {
  const current = new URL(client.url);
  // Private query/fragment state bypasses caching, but still needs shell recovery.
  return current.origin === self.location.origin && isShellPage(current.pathname);
}
async function resetWindow(client: WindowClient): Promise<boolean> {
  const current = new URL(client.url);
  if (!resettableWindow(client)) {
    return false;
  }
  return !!(await client.navigate(
    `/sw-update.html#next=${encodeURIComponent(current.pathname + current.search + current.hash)}`,
  ));
}
// A fast fingerprint response can arrive before Chromium exposes the newly
// navigating window through clients.matchAll(). Wait for that window to commit;
// otherwise the update notification is silently lost on mobile/slow machines.
async function retireNavigation(event: FetchEvent): Promise<void> {
  const navigation = event.request.mode === 'navigate';
  const id = navigation ? event.resultingClientId : event.clientId;
  const destination = new URL(
    navigation ? event.request.url : event.request.referrer || self.location.origin,
  );
  for (let attempt = 0; attempt < 40; attempt++) {
    // Chromium can retire the resultingClientId while committing a navigation.
    // Recover the committed same-route window instead of losing the update.
    const windows = await self.clients.matchAll({ type: 'window' });
    // An obsolete worker must not redirect a window already claimed by its replacement.
    const direct = windows.find((client) => client.id === id);
    const matching = windows.filter((candidate) => {
      const current = new URL(candidate.url);
      return (
        current.origin === destination.origin &&
        current.pathname === destination.pathname &&
        current.search === destination.search
      );
    });
    // Subresource referrers identify their window. If Chromium has lost both
    // identifiers, recover every managed window rather than an arbitrary tab.
    const candidates = direct
      ? [direct]
      : matching.length > 0
        ? matching
        : navigation
          ? []
          : windows;
    let retiring = false;
    for (const client of candidates) {
      if (!('navigate' in client) || !resettableWindow(client)) {
        continue;
      }
      // Awaiting navigate here can deadlock the original fetch and updater.
      void resetWindow(client).catch(() => {
        /* A superseded or closed tab recovers on its next navigation. */
      });
      retiring = true;
    }
    if (retiring) {
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  }
}
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }
  const navigation = request.mode === 'navigate';
  const key = cacheKey(url, navigation);
  if (!key) {
    return;
  } // API, OAuth, MCP, webhook, update files, and unknown routes stay network-only; fingerprinted landing/connect media are lazily cached as optional assets.
  event.respondWith(
    (async () => {
      const hit = await caches.match(key, { cacheName: name });
      if (hit) {
        if (navigation) {
          const check = (versionCheck ??= changed());
          event.waitUntil(
            (async () => {
              try {
                const versionChanged = await check;
                if (!versionChanged) {
                  return;
                }
                await retireNavigation(event);
              } finally {
                if (versionCheck === check) {
                  versionCheck = undefined;
                }
              }
            })(),
          );
        }
        return hit;
      }
      const shellReady = await caches.has(name);
      if (!optionalAsset(key) || !shellReady) {
        // Missing required files mean this generation is incomplete. Never repair
        // it from the network: unregister and clear everything before refetching.
        event.waitUntil(retireNavigation(event));
        return new Response(
          navigation
            ? '<!doctype html><html><head><title>Daymerit</title></head><body></body></html>'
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
      // Optional content-addressed modules and fingerprinted media are downloaded once, when first used.
      const response = await fetch(key, { cache: 'no-store', credentials: 'omit' });
      if (response.status === 200 && !response.redirected && shellReady) {
        const copy = response.clone();
        event.waitUntil(
          (async () => {
            const stillReady = await caches.has(name);
            if (stillReady) {
              await (await caches.open(name)).put(key, copy);
            }
          })(),
        );
      }
      return response;
    })(),
  );
});
