---
title: Service Worker and Caching
description: Index-only installation, verified on-demand public assets, foreground version checks and coordinated recovery.
---

Daymerit hard-caches the public application shell in `daymerit-shell-<BUILD_ID>`. Calendar data and account state always require a connection. Loading an app page once does not guarantee offline access to everything on that page. Requests made before the first worker takes control can bypass it entirely.

## Installation and first use

The [build](https://github.com/werreour/daymerit/blob/main/scripts/build/app.ts) inlines CSS, fingerprints public output, writes the generation to `/version.json` and embeds expected asset SHA-256 digests in `/sw.js`. An accepted installation always fetches the public index from the canonical URL `/` with omitted credentials and HTTP caching disabled. It verifies the digest, caches the document as `/index.html`, then checks the published generation again. A mismatch fails installation and removes the incomplete cache.

The [cache policy](https://github.com/werreour/daymerit/blob/main/src/sw/shared/cache-policy.ts) maps recognized application routes to that single index entry. For example, a day review and Settings share the document. The original URL stays in the browser. Queries, fragments and account identifiers never become cache keys.

| Request                                                                                                                | Handling                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public navigations to `/landing`, `/connect`, `/terms` and `/privacy`                                                  | On first use fetch the clean URL and store under the matching HTML filename.                                                                                                                                     |
| Public scripts including `/theme.js`, password dictionaries, icons, manifest, posters, clips, fonts and font licenses  | On first use fetch the complete asset and verify it against the current worker's manifest.                                                                                                                       |
| `/api/*`, `/oauth/*`, `/.well-known/*`, `/mcp`, `/shortcuts/message`, `/webhook`                                       | Always use the network.                                                                                                                                                                                          |
| Version, worker and updater files, unknown paths, cross-origin requests, non-GET methods and subresources with queries | Bypass Cache Storage.                                                                                                                                                                                            |
| Navigation with `oauth`, `email`, `reset-sw` or `__dm_bust` parameters                                                 | Bypass Cache Storage. A browser may omit the fragment from the fetch event, in which case only the public index can be served. The client captures email tokens in memory and removes them from the address bar. |

The [worker](https://github.com/werreour/daymerit/blob/main/src/sw/worker/sw.ts) shares simultaneous downloads for the same key. It checks status, redirects and bytes before admitting a response. A missing or changed release asset triggers recovery. Ordinary connectivity failures leave the working generation intact. A previously unseen resource can be unavailable offline. Successful entries have no time-based expiry or revalidation. A late write uses the handle captured before the download, so a deleted cache stays deleted.

The standalone owner report at `/stats` and its script always use the network. Its shared theme, icon and manifest URLs include `?standalone` so they bypass even an older worker whose shell is incomplete. Calendar routes such as `/stats/day/YYYY-MM-DD` still use the app shell.

## Foreground checks

[Browser registration](https://github.com/werreour/daymerit/blob/main/src/sw/browser/register.ts) recognizes a live worker through a shell-status message. A warm navigation needs no HTML, script or version request. On return to the foreground, focus and visibility events share an in-flight check and a 500 ms debounce. The browser compares the controller's generation with a network-only `/version.json` response. A timeout after eight seconds, failed request or malformed fingerprint leaves the working cache usable. A different valid fingerprint triggers the updater if the same controller still owns the tab.

## Generation reset and shell recovery

1. The browser opens `/sw-update.html#next=...` with the original path, query and fragment encoded together. A lost index can bootstrap the updater directly at the requested URL. The updater's icons and manifest use `?standalone` so they bypass the shell being replaced.
2. [Recovery](https://github.com/werreour/daymerit/blob/main/src/sw/browser/reset-shell.ts) accepts only a local destination, strips reset parameters and takes the exclusive `daymerit-shell-update` Web Lock where supported. Ordinary registration takes this lock in shared mode. This keeps competing updates and registrations out until activation and verification finish.
3. Another tab may already have completed the reset. Recovery checks the build, registration, index and absence of a pending marker. Missing lazy assets are normal.
4. For replacement, recovery takes the shorter `daymerit-shell-reset` lock exclusively. It unregisters the worker, clears all application shell caches and writes a random ID under `/shell-reset` in `daymerit-reset-pending`. It registers `/sw.js?reset=<id>` with HTTP update caching disabled, then releases this lock before waiting for activation. A matching marker permits installation even while another tab retains the old registration. The old worker needs this lock in shared mode to handle cache misses. Holding it through activation can deadlock the browser while it waits for those requests to finish.
5. The replacement verifies the index and generation, removes the marker, activates and claims clients. Recovery verifies readiness before replacing the current history entry with the destination. On failure it offers a localized retry.

On browsers with Web Locks, a normal tab can recognize a reset marker abandoned by a closed updater. Once no worker is installing or waiting and the tab has acquired its shared lock, it returns through the updater for a coordinated reset.

If an asset fails verification and the network still advertises the same build, automatic recovery stops at the localized update page. This prevents a reload loop while the files on the edge disagree. Reload manually once the files match. The original destination stays in the recovery fragment.

A browser-initiated replacement with an existing active worker and no reset authorization skips prefetch. If the new generation has no shell it sends controlled windows through recovery. For a forced reset, visit `/?reset-sw=1` while online. See [troubleshooting](../operations/troubleshooting.md).
