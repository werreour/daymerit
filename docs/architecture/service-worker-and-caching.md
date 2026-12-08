---
title: Service Worker and Caching
description: Hard-cached public app shell, strict network-only rules for private traffic, and build-fingerprint generation resets.
---

Daymerit uses a service worker ([src/sw/worker/sw.ts](https://github.com/werreour/daymerit/blob/main/src/sw/worker/sw.ts)) for fast repeat loads of the **public application shell only**. It does **not** cache private calendar data, API responses, or user state, and Daymerit does **not** provide offline data sync.

## What Is Cached (and What Never Is)

The cache policy lives in [src/sw/shared/cache-policy.ts](https://github.com/werreour/daymerit/blob/main/src/sw/shared/cache-policy.ts) and uses versioned Cache Storage buckets named `daymerit-shell-<BUILD_ID>`:

### Precached Startup Shell (`STARTUP`)

- Canonical HTML documents: `/index.html` (for `/`), `/connect.html` (for `/connect`), `/terms.html` (for `/terms`), and `/privacy.html` (for `/privacy`). During install, the worker fetches canonical clean URLs (`/`, `/connect`, `/terms`, `/privacy`) with `{ cache: 'no-store', credentials: 'omit' }` because Cloudflare Workers Assets canonicalizes `.html` URLs with redirects, and stores them under stable `*.html` cache keys.
- Public scripts: `/app.js` and `/connect-page.js`.
- Public icons and manifest (`PUBLIC_ASSETS` in [src/shared/assets.ts](https://github.com/werreour/daymerit/blob/main/src/shared/assets.ts)): `/favicon.ico`, `/favicon.svg`, `/favicon-16x16.png`, `/favicon-32x32.png`, `/favicon-48x48.png`, `/apple-touch-icon.png`, `/android-chrome-192x192.png`, `/android-chrome-512x512.png`, and `/site.webmanifest`.

### Lazily Cached Content-Addressed Asset

- `/password-strength-<16-hex>.js`: Excluded from `STARTUP` so users who never choose a new password do not download zxcvbn dictionaries. When first requested without query parameters while the current shell cache is intact, the worker fetches it (`credentials: 'omit'`) and stores it in the active `daymerit-shell-<BUILD_ID>` cache.

### Strictly Network-Only (Never Cached)

Every request where `cacheKey(url, navigation)` returns `null` bypasses the service worker and goes directly to the network:

- All `/api/*`, `/oauth/*`, `/.well-known/*`, `/mcp`, and `/webhook` endpoints.
- Control and metadata assets: `/version.json`, `/sw.js`, `/sw-update.html`, and `/sw-update.js`.
- Any non-`GET` request, cross-origin request, or unknown path.
- Any subresource request with a query string (for example `/app.js?token=...`).
- Navigation URLs containing sensitive or control parameters: `?oauth=...`, `?email=...`, `#email=...`, `?reset-sw=...`, or `?__dm_bust=...`.

## Canonical Shell Keys and Private Navigation Parameters

For ordinary calendar routes such as `/?month=2026-12` or `/?view=day&date=2026-12-05&screen=period`, `cacheKey()` strips the query string and resolves to the single immutable `/index.html` cache entry—query strings and fragments are **never** stored as cache keys.

For private navigation parameters:

- `?oauth=...` and `?email=...` always return `null` from `cacheKey()`, bypassing Cache Storage to the network.
- `#email=...` also returns `null` when the browser includes the fragment in `Request.url`. In browsers that strip URL fragments before `FetchEvent`, navigating to `/#email=<token>` receives the immutable public `/index.html` shell from Cache Storage without ever storing the fragment in Cache Storage; the browser then reads `location.hash` in client JS to inspect the token over the network.
- Static assets in [public/_headers](https://github.com/werreour/daymerit/blob/main/public/_headers) and wrapped JSON, OAuth, and MCP responses send `Cache-Control: no-store`, ensuring browsers do not serve stale HTTP-cached HTML or private API payloads.

## Generation Reset Flow (No Per-Navigation Revalidation)

Daymerit does **not** revalidate HTML or JS files on every navigation. Instead, [scripts/build/app.ts](https://github.com/werreour/daymerit/blob/main/scripts/build/app.ts) computes a SHA-256 `buildId` across all startup assets, the fingerprinted password-strength module, update files, service worker source, and `public/_headers`, writes it to `/version.json`, and compiles it into `/sw.js` as `BUILD_ID`.

```text
1. Cached navigation hits /index.html immediately (0-RTT shell)
2. Worker runs one deduplicated background fetch: GET /version.json (cache: 'no-store', 8s timeout)
3. If data.buildId === BUILD_ID -> nothing else happens
4. If data.buildId !== BUILD_ID -> retireNavigation() navigates the tab to:
       /sw-update.html#next=<encodeURIComponent(pathname + search + hash)>
5. /sw-update.js (src/sw/browser/update.ts):
     - Validates next via localDestination() (blocks external hosts, //, \, CRLF, strips reset-sw & __dm_bust)
     - Unregisters all service workers at scope <origin>/
     - Deletes all daymerit-shell-* caches
     - Redirects to next + ?__dm_bust=<timestamp>
6. Fresh page loads from network, boot.ts calls registerAppShell():
     - Strips __dm_bust with history.replaceState() (preserving route, ?oauth=, #email=, etc.)
     - Registers fresh /sw.js with updateViaCache: 'none' -> precaches new generation
```

## Recovery Guarantees

- **Incomplete cache**: If a required `STARTUP` file is missing from `daymerit-shell-<BUILD_ID>`, the worker never silently repairs individual files from the network (which could mix assets across releases). It triggers `retireNavigation()` to run a clean `/sw-update.html` reset while preserving the current route, query parameters, and hash fragment.
- **Browser-triggered worker replacement**: If a browser installs a replacement `/sw.js` while an active controller exists, the new worker skips precaching during `install`, takes over on `activate`, detects that its `daymerit-shell-<BUILD_ID>` cache does not exist, and sends open windows through `/sw-update.html`.
- **Manual reset escape hatch**: Visiting `/?reset-sw=1` (or `/connect?reset-sw=1`) immediately redirects via [src/sw/browser/register.ts](https://github.com/werreour/daymerit/blob/main/src/sw/browser/register.ts) to `/sw-update.html`, clearing the service worker and shell caches and returning to the clean route.
- **Non-blocking registration**: `revealApp()` ([src/client/boot.ts](https://github.com/werreour/daymerit/blob/main/src/client/boot.ts)) starts service-worker registration and `__dm_bust` cleanup immediately without waiting for fonts or animation frames, and swallows registration failures so a blocked service worker never prevents sign-in or rendering.
