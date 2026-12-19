import { currentBuild } from '../shared/version.js';
/// <reference lib="webworker" />
import {
  CACHE_PREFIX,
  RESET_CACHE,
  RESET_KEY,
  SHELL_STATUS,
  SHELL_RECOVER,
  privateFragment,
  SHELL_RESET_LOCK,
  cacheKey,
  canonicalPagePath,
  isShellPage,
} from '../shared/cache-policy.js';
declare const self: ServiceWorkerGlobalScope;
declare const BUILD_ID: string;
declare const ASSET_HASHES: Record<string, string>;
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
      const index = await verifiedAsset('/index.html');
      if (!index) {
        throw Error('Missing index shell');
      }
      try {
        const cache = await caches.open(name);
        await cache.put('/index.html', index);
        const installed = await currentBuild();
        if (installed !== BUILD_ID) {
          throw Error('App generation changed during installation');
        }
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
function resettableWindow(client: Client): boolean {
  const current = new URL(client.url);
  // Private query/fragment state bypasses caching, but still needs shell recovery.
  return current.origin === self.location.origin && isShellPage(current.pathname);
}
async function resetWindow(client: WindowClient, failed = ''): Promise<boolean> {
  const current = new URL(client.url);
  if (!resettableWindow(client)) {
    return false;
  }
  if (privateFragment(current) || current.searchParams.has('email')) {
    client.postMessage(SHELL_RECOVER);
    return true;
  }
  return !!(await client.navigate(
    `/sw-update.html#next=${encodeURIComponent(current.pathname + current.search + current.hash)}&failed=${failed}`,
  ));
}
// Subresource recovery runs in the owning window. A lost client ID may
// occur during navigation, in which case recover only managed windows.
async function retireNavigation(event: FetchEvent, failed: string) {
  const windows = await self.clients.matchAll({ type: 'window' });
  const client = windows.find((item) => item.id === event.clientId);
  await Promise.allSettled(
    (client ? [client] : windows).map((window) => resetWindow(window, failed)),
  );
}

class GenerationMismatch extends Error {
  constructor(readonly failed = '') {
    super();
  }
}

async function verifiedAsset(key: string): Promise<Response | undefined> {
  const expected = ASSET_HASHES[key];
  if (!expected) {
    return undefined;
  }
  const response = await fetch(canonicalPagePath(key) ?? key, {
    cache: 'no-store',
    credentials: 'omit',
  });
  if (response.status !== 200 || response.redirected) {
    if (response.status === 404 || response.redirected) {
      throw new GenerationMismatch(BUILD_ID);
    }
    throw Error('Asset fetch failed');
  }
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (actual !== expected) {
    throw new GenerationMismatch(BUILD_ID);
  }
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(bytes, { headers });
}

async function activeCache() {
  // Capture a handle BEFORE fetching. Writes to a detached handle cannot
  // recreate a retired named cache. Resets hold the exclusive form of this lock.
  const open = async () => {
    const ready = await caches.match('/index.html', { cacheName: name });
    return ready ? caches.open(name) : undefined;
  };
  return navigator.locks
    ? navigator.locks.request(SHELL_RESET_LOCK, { mode: 'shared' }, open)
    : open();
}
const pending = new Map<string, Promise<Response>>();
async function download(key: string) {
  const cache = await activeCache();
  if (!cache) {
    throw new GenerationMismatch();
  }
  const hit = await cache.match(key);
  if (hit) {
    return hit;
  }
  const response = await verifiedAsset(key);
  if (!response) {
    throw new GenerationMismatch();
  }
  await cache.put(key, response.clone());
  return response;
}
async function serve(event: FetchEvent, key: string) {
  const hit = await caches.match(key, { cacheName: name });
  if (hit) {
    return hit;
  }
  try {
    if (key === '/index.html') {
      throw new GenerationMismatch();
    }
    let work = pending.get(key);
    if (!work) {
      work = download(key).finally(() => pending.delete(key));
      pending.set(key, work);
    }
    return (await work).clone();
  } catch (error) {
    if (error instanceof GenerationMismatch) {
      if (event.request.mode === 'navigate') {
        return new Response(
          `<!doctype html><html data-failed="${error.failed}"><title>Daymerit</title><script type="module" src="/sw-update.js"></script>`,
          {
            headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' },
          },
        );
      }
      // The app may not have installed the message listener yet. Run the
      // replacement in this window, where the original fragment is available.
      if (key === '/app.js' && event.request.destination === 'script') {
        return new Response(
          `document.documentElement.dataset.failed=${JSON.stringify(error.failed)};import('/sw-update.js');`,
          { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } },
        );
      }
      event.waitUntil(retireNavigation(event, error.failed));
    }
    return new Response('Public asset unavailable', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }
  const key = cacheKey(url, request.mode === 'navigate');
  if (key && (key === '/index.html' || Object.hasOwn(ASSET_HASHES, key))) {
    event.respondWith(serve(event, key));
  }
});
