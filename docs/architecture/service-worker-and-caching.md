---
title: Service Worker and Caching
description: Hard-cached public app shell, strict network-only rules for private traffic, and build-fingerprint generation resets.
---

Daymerit uses a service worker ([src/sw/worker/sw.ts](https://github.com/werreour/daymerit/blob/main/src/sw/worker/sw.ts)) for fast repeat loads of the **public application shell only**. It does **not** cache private calendar data, API responses, or user state, and Daymerit does **not** provide offline data sync.

## What Is Cached (and What Never Is)

The cache policy lives in [src/sw/shared/cache-policy.ts](https://github.com/werreour/daymerit/blob/main/src/sw/shared/cache-policy.ts) and uses versioned Cache Storage buckets named `daymerit-shell-<BUILD_ID>`. A transient coordination bucket (`daymerit-reset-pending`, key `/shell-reset`) is used only during an authorized shell reset and deleted once the replacement precaches or fails.

### Precached Startup Shell (`STARTUP`)

- Canonical HTML documents: `/index.html` (shared by `/` and every recognized SPA route via `isAppShellRoute()` in [src/shared/app-routes.ts](https://github.com/werreour/daymerit/blob/main/src/shared/app-routes.ts)), `/connect.html` (for `/connect`), `/landing.html` (for `/landing`), `/terms.html` (for `/terms`), and `/privacy.html` (for `/privacy`). During install, the worker fetches canonical clean URLs (`/`, `/connect`, `/landing`, `/terms`, `/privacy`) with `{ cache: 'no-store', credentials: 'omit' }` because Cloudflare Workers Assets canonicalizes `.html` URLs with redirects, and stores them under stable `*.html` cache keys. Because nested SPA paths such as `/day/2026-12-10` render this single `/index.html`, [src/client/index.html](https://github.com/werreour/daymerit/blob/main/src/client/index.html) references `/app.js` (and `/styles.css` in source, before the production build inlines CSS into `<style id="app-styles">`) with root-absolute paths.
- Public scripts: `/app.js`, `/connect-page.js`, and `/landing.js`.
- Public icons, manifest, and landing screenshots (`PUBLIC_ASSETS` in [src/shared/assets.ts](https://github.com/werreour/daymerit/blob/main/src/shared/assets.ts) and `LANDING_IMAGES` in [src/shared/landing-media.ts](https://github.com/werreour/daymerit/blob/main/src/shared/landing-media.ts)): `/favicon.ico`, `/favicon.svg`, `/favicon-16x16.png`, `/favicon-32x32.png`, `/favicon-48x48.png`, `/apple-touch-icon.png`, `/android-chrome-192x192.png`, `/android-chrome-512x512.png`, `/site.webmanifest`, and the fingerprinted landing demo screenshots.

### Lazily Cached Content-Addressed Assets

Excluded from `STARTUP` so users only download them on demand; when requested without query parameters while the current shell cache is intact, the worker fetches them (`credentials: 'omit'`) and stores them in the active `daymerit-shell-<BUILD_ID>` cache:

- `/password-strength-<16-hex>.js`: zxcvbn password-strength dictionaries loaded only when choosing a new password.
- `/landing-media/<name>-<16-hex>.(png|webp|mp4)` and `/connect-media/<name>-<16-hex>.(png|webp|mp4)`: content-addressed landing clips plus `/connect` walkthrough WebP covers, MP4 videos, and Apple Shortcuts & Siri hero WebP posters (`siri-ios-poster-*`, `siri-mac-poster-*`).

### Strictly Network-Only (Never Cached)

Every request where `cacheKey(url, navigation)` returns `null` bypasses the service worker and goes directly to the network:

- All `/api/*`, `/oauth/*`, `/.well-known/*`, `/mcp`, `/shortcuts/message`, and `/webhook` endpoints (`tests/cache-policy.test.ts` verifies `/shortcuts/message` stays network-only).
- Control and metadata assets: `/version.json`, `/sw.js`, `/sw-update.html`, and `/sw-update.js`.
- Any non-`GET` request, cross-origin request, or unknown path.
- Any subresource request with a query string (for example `/app.js?token=...`).
- Navigation URLs containing sensitive or control parameters: `?oauth=...`, `?email=...`, `#email=...`, `?reset-sw=...`, or legacy `?__dm_bust=...`.

## Canonical Shell Keys and Private Navigation Parameters

For every recognized SPA route (such as `/month/2026-12`, `/day/2026-12-05`, `/settings`, `/connections/siri/mac`, or legacy query URLs like `/?month=2026-12` and `/?view=day&date=2026-12-05&screen=period`), `cacheKey()` strips the path parameters and query string and resolves to the single immutable `/index.html` cache entry—per-route paths, query strings, and fragments are **never** stored as separate cache keys. Unrecognized or invalid paths return `null`, bypass Cache Storage, and fall through to the network (normally `404`). Separate public pages (`/connect`, `/landing`, `/terms`, `/privacy`) continue mapping to their own canonical HTML shell entries.

For private navigation parameters:

- `?oauth=...` and `?email=...` always return `null` from `cacheKey()`, bypassing Cache Storage to the network.
- `#email=...` also returns `null` when the browser includes the fragment in `Request.url`. In browsers that strip URL fragments before `FetchEvent`, navigating to `/#email=<token>` receives the immutable public `/index.html` shell from Cache Storage without ever storing the fragment in Cache Storage; the browser then reads `location.hash` in client JS to inspect the token over the network.
- Static assets in [public/_headers](https://github.com/werreour/daymerit/blob/main/public/_headers) and wrapped JSON, OAuth, MCP, and Apple Shortcuts responses send `Cache-Control: no-store`, ensuring browsers do not serve stale HTTP-cached HTML or private API payloads. (The service worker only intercepts same-origin `GET` requests, so `POST /shortcuts/message` also bypasses it unconditionally.)

## Generation Reset and Shell Recovery Protocol (No Per-Navigation Revalidation)

Daymerit does **not** revalidate HTML, scripts, or `/sw.js` on every navigation. Instead, [scripts/build/app.ts](https://github.com/werreour/daymerit/blob/main/scripts/build/app.ts) computes a SHA-256 `buildId` across all startup assets, the fingerprinted password-strength module, update files, service worker source, and `public/_headers`, writes it to `/version.json`, and compiles it into `/sw.js` as `BUILD_ID`.

On warm page loads, `registerAppShell()` ([src/sw/browser/register.ts](https://github.com/werreour/daymerit/blob/main/src/sw/browser/register.ts)) checks an existing `/` registration by sending `daymerit:shell-status` over a `MessageChannel` (`shellBuild()` in `src/sw/browser/worker-status.ts`, 800 ms timeout). If the active worker responds with its `buildId`, `registerAppShell()` returns immediately without calling `registration.update()` or fetching `/sw.js`. Only missing registrations or unrecognized legacy workers register `/sw.js` and trigger an update check.

When a release changes, recovery is coordinated inside `/sw-update.html` (`recoverShell()` in `src/sw/browser/reset-shell.ts`) before returning to the app:

```text
1. Cached navigation hits /index.html immediately (0-RTT shell)
2. Worker runs one deduplicated background fetch: GET /version.json (cache: 'no-store', 8s timeout)
3. If data.buildId === BUILD_ID -> nothing else happens
4. If data.buildId !== BUILD_ID -> retireNavigation() navigates controlled windows to:
       /sw-update.html#next=<encodeURIComponent(pathname + search + hash)>
5. /sw-update.js (src/sw/browser/update.ts) calls recoverShell() (src/sw/browser/reset-shell.ts):
     - Validates next via localDestination() (blocks external hosts, //, \, CRLF, strips reset-sw & __dm_bust)
     - Holds an exclusive 'daymerit-shell-reset' Web Lock through recovery; ordinary app registration
       takes the same lock in shared mode so it cannot interrupt a replacement installation
     - Fetches /version.json (64-hex buildId). If the active / worker already reports that buildId and
       daymerit-shell-<buildId> contains every STARTUP entry, updateViaCache is 'none', and no reset
       marker remains, reuses the finished generation (unless an explicit ?reset-sw requests clearing)
     - Otherwise unregisters / service workers, deletes daymerit-shell-* and daymerit-reset-pending caches,
       and writes a random resetId UUID to daymerit-reset-pending (/shell-reset)
     - Registers /sw.js?reset=<resetId> (updateViaCache: 'none') directly from /sw-update.html
     - New worker verifies ?reset=<resetId> matches daymerit-reset-pending, precaches all STARTUP files
       into daymerit-shell-<BUILD_ID>, deletes daymerit-reset-pending, and calls skipWaiting()
     - Updater waits up to 45s for activation and verifies shellBuild(worker) === buildId,
       complete STARTUP cache, and absence of daymerit-reset-pending
     - Redirects cleanly via location.replace(next) (no cache-busting query parameter needed)
```

## Recovery Guarantees

- **Multi-tab retained registration & lock coordination**: Another open tab can keep an old active service worker registration alive even after `unregister()`. Authorizing the replacement install with a matching `?reset=<resetId>` query parameter and `daymerit-reset-pending` marker lets the fresh worker precache and take over cleanly, while the `daymerit-shell-reset` Web Lock ensures simultaneous updater tabs perform only one reset and reuse the completed build.
- **Fail-safe retry**: If installing or verifying the replacement shell fails (for example due to a network outage), `recoverShell()` deletes `daymerit-reset-pending` and `/sw-update.html` stays in place with a localized retry message instead of redirecting into a broken or half-cached shell.
- **Obsolete worker isolation**: `retireNavigation()` only selects windows returned by `self.clients.matchAll({ type: 'window' })` (windows controlled by that worker), so a superseded worker cannot redirect a tab already claimed by its replacement.
- **Incomplete cache**: If a required `STARTUP` file is missing from `daymerit-shell-<BUILD_ID>`, the worker never silently repairs individual files from the network (which could mix assets across releases). It triggers `retireNavigation()` to run a clean `/sw-update.html` recovery while preserving the current route, query parameters, and hash fragment.
- **Unauthorized browser-triggered worker replacement**: If a browser installs a replacement `/sw.js` while an active controller exists without a matching `?reset=<resetId>` marker, the new worker skips precaching during `install`, calls `skipWaiting()`, detects on `activate` that its `daymerit-shell-<BUILD_ID>` cache does not exist, and sends controlled windows through `/sw-update.html`.
- **Manual reset escape hatch**: Visiting `/?reset-sw=1` (or `/connect?reset-sw=1`) immediately redirects via [src/sw/browser/register.ts](https://github.com/werreour/daymerit/blob/main/src/sw/browser/register.ts) to `/sw-update.html`, forcing a fresh cache/registration even when the current build looks complete, then returning to the clean route.
- **Non-blocking registration**: `revealApp()` ([src/client/boot.ts](https://github.com/werreour/daymerit/blob/main/src/client/boot.ts)) starts service-worker registration (and strips any legacy `?__dm_bust` query parameter) immediately without waiting for fonts or animation frames, and swallows registration failures so a blocked service worker never prevents sign-in or rendering.
