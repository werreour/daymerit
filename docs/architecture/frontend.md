---
title: Frontend Architecture
description: Preact and Signals stores, typed API transport, Linaria inline CSS, ten-locale i18n, Markdown rendering, and client-side data export.
---

The Daymerit web client lives under [src/client/](https://github.com/werreour/daymerit/tree/main/src/client) and compiles into three page entry points (`app.tsx` for `/`, `connect-page.ts` for `/connect`, and `landing/index.tsx` for `/landing`), plus a lazy password-strength chunk (`password-strength-<hash>.js`).

## State Management: Preact + Signals Stores

Application state is organized into three cohesive `@preact/signals` stores wired in [src/client/stores/index.ts](https://github.com/werreour/daymerit/blob/main/src/client/stores/index.ts):

- **`SessionStore` ([src/client/stores/session-store.ts](https://github.com/werreour/daymerit/blob/main/src/client/stores/session-store.ts))**:
  - Owns `phase` (`loading`, `signed_out`, `authenticated`, `error`), `profile`, `scoringGuide`, `authBootstrap`, `oauthRequest`, `currentDay`, and modal flags (`settingsOpen`, `monthPickerOpen`).
  - Auto-persists the browser's detected IANA time zone on first sign-in if `profile.time_zone` is null.
  - Handles account-switch detection (`409` from `If-Daymerit-Account`), cross-tab refresh, and clean teardown of all private state on sign-out.
  - Parses `?oauth=...` into `OAuthConsentDialog` once authenticated and detects `#email=<token>` before loading an authenticated snapshot, including on signed-in boot, to pre-inspect email challenges.
- **`CalendarStore` ([src/client/stores/calendar-store.ts](https://github.com/werreour/daymerit/blob/main/src/client/stores/calendar-store.ts))**:
  - Tracks month overview rollups (`overviewDays`, `availableMonths`, `overviewSnapshot`), the active period/day `eventWindow` (`events`, `nextCursor`, `snapshot`), and individually resolved deep-linked events (`resolvedEvents`, `missingEventIds`).
  - Uses dedicated `RequestLane` abort controllers (`monthLane`, `eventsLane`, `detailLane`) so rapid month or panel navigation cancels stale in-flight requests cleanly.
  - Reconciles overview and event-page snapshots when mutations occur between requests and prevents duplicate cursor loops (`seenCursors`).
- **`NavigationStore` ([src/client/stores/navigation-store.ts](https://github.com/werreour/daymerit/blob/main/src/client/stores/navigation-store.ts))**:
  - Wraps the query-parameter history router ([src/client/router.ts](https://github.com/werreour/daymerit/blob/main/src/client/router.ts) and [src/client/calendar/route-url.ts](https://github.com/werreour/daymerit/blob/main/src/client/calendar/route-url.ts)) supporting `view` (`day` | `week` | `month`), `date`, `month`, `screen` (`calendar` | `journal` | `stats` | `period` | `rubric` | `event` | `connect`), `event`, and `agent` (`chatgpt` | `grok` | `claude` | `agents` | `other`).
  - Drives `document.startViewTransition` when moving between the calendar and the full-screen assistant connect guide, respecting `prefers-reduced-motion: reduce`.

## Typed API Transport and Conditional Requests

All browser API calls flow through [src/client/api/transport.ts](https://github.com/werreour/daymerit/blob/main/src/client/api/transport.ts) and typed domain modules (`account.ts`, `auth.ts`, `calendar.ts`, `connections.ts`, `guide.ts`):

- Enforces `cache: 'no-store'`, `credentials: 'same-origin'`, and a 15-second default timeout (`DEFAULT_TIMEOUT_MS = 15_000`) combined with caller `AbortSignal` via `AbortSignal.any`.
- Attaches `If-Daymerit-Account` on account-scoped requests and `If-None-Match` on cacheable read endpoints (`GET /api/calendar`, `GET /api/rubric`, first-page `GET /api/events`) so unchanged snapshots return `304 Not Modified`.
- Validates responses with Zod schemas and normalizes server/OAuth error messages into localized UI catalog keys, parsing `Retry-After` headers (clamped to 3600 seconds).

## Build-Time Inlined Linaria CSS and Boot Reveal

- Component styles are colocated in `*.styles.ts` files using `@linaria/core` and design tokens in [src/client/styles/theme/tokens.css](https://github.com/werreour/daymerit/blob/main/src/client/styles/theme/tokens.css).
- During `npm run build` ([scripts/build/app.ts](https://github.com/werreour/daymerit/blob/main/scripts/build/app.ts)), `@wyw-in-js/esbuild` extracts all CSS to `dist/app.css` (and `dist/landing.css` for the landing page), which the build script inlines directly into `<style id="app-styles">` inside `dist/index.html`, `dist/connect.html`, and `dist/landing.html`, then deletes the standalone CSS files. This eliminates render-blocking stylesheet fetches and pairs with `style-src 'self' 'unsafe-inline'` in `public/_headers`. The build also injects `<!-- connect-preloads -->` into `dist/connect.html` (`<link rel="preload" as="image" type="image/webp">` for the default walkthrough cover) and copies fingerprinted media into `dist/landing-media/` and `dist/connect-media/` after verifying their SHA-256 filename hashes.
- Both HTML pages start with `<html lang="en" data-booting>` to hide initial layout until fonts finish loading and two animation frames complete. The main app additionally waits for `SessionStore` to settle; the standalone `/connect` page does not load a session (`revealApp()` in [src/client/boot.ts](https://github.com/werreour/daymerit/blob/main/src/client/boot.ts)).

## Localization (Ten UI Locales)

[src/client/i18n/index.ts](https://github.com/werreour/daymerit/blob/main/src/client/i18n/index.ts) uses `i18next` backed by a Preact signal and ten static catalogs defined in [src/shared/i18n/languages.json](https://github.com/werreour/daymerit/blob/main/src/shared/i18n/languages.json):

- Supported codes: `en` (`en-GB`), `zh` (`zh-CN`), `es` (`es-ES`), `fr` (`fr-FR`), `pt` (`pt-PT`), `ru` (`ru-RU`), `de` (`de-DE`), `ja` (`ja-JP`), `it` (`it-IT`), and `uk` (`uk-UA`).
- Resolution order (automatic language selection is unchanged): `?lang=<code>` preview query parameter (non-persistent) -> `localStorage['ritm-language']` -> `navigator.language` -> `'en'`. Signed-in profiles override the local preference with `profile.language` unless `?lang=` preview mode is active.
- Both `<html lang>` and `document.title` (`'Daymerit — activity calendar'`) are localized immediately on initialization via `syncDocumentLanguage()` (using `instance.getFixedT(...)`) and updated on every `languageChanged` event.
- Calendar dates, weekday names, and ranges use `Intl.DateTimeFormat` with the active locale and account time zone ([src/client/calendar/model.ts](https://github.com/werreour/daymerit/blob/main/src/client/calendar/model.ts)); point totals and targets use `Intl.NumberFormat`.
- ESLint's `source/english-text` rule keeps source identifiers and comments in English; translation strings belong strictly in the locale JSON catalogs and dedicated server copy tables.

## Public Landing Page

`src/client/landing/` contains the public product overview, its own ten-locale copy, and colocated styles. The build prerenders English HTML with `preact-render-to-string` and inlines the extracted CSS. JavaScript hydrates that markup and selects the preferred language before the initial reveal; readable English remains available without JavaScript. The language picker shares the app's preference resolution and storage key through `src/client/i18n/preferences.ts`.

The landing page makes no account-data requests. Its GitHub link uses `SOURCE_URL`; logos open the application, and `About Daymerit` links return from sign-in, Settings, assistant instructions, and legal pages. Terms and Privacy remain English. Fictional demo images and two five-second clips live in `public/landing-media/` with content-addressed filenames. Screenshots are precached with the public shell; clips load on demand and enter the same immutable cache. Captured product UI stays English, with a note on translated landing pages.

## Assistant Connect Guide

[src/client/assistant/](https://github.com/werreour/daymerit/tree/main/src/client/assistant) renders the same five-tab setup guide both standalone on `/connect` ([src/client/connect-page.ts](https://github.com/werreour/daymerit/blob/main/src/client/connect-page.ts)) and inside the signed-in app (`/?screen=connect` via [src/client/AppShell.tsx](https://github.com/werreour/daymerit/blob/main/src/client/AppShell.tsx)):

- **Five assistant tabs** ([src/client/assistant/agents.ts](https://github.com/werreour/daymerit/blob/main/src/client/assistant/agents.ts)): `ChatGPT`, `Grok`, `Claude`, `Agents` (Codex, Antigravity (AGY), Claude Code with copyable per-agent MCP config snippets and CLI commands), and `Other` (any Streamable HTTP remote MCP client), each with plan or technical prerequisite callouts and four collapsible steps localized across all ten UI locales.
- **Language selector** ([src/client/assistant/ConnectLanguagePicker.tsx](https://github.com/werreour/daymerit/blob/main/src/client/assistant/ConnectLanguagePicker.tsx)): Switches the guide language live via `role="radiogroup"` controls backed by `localStorage['ritm-language']` on `/connect`. When signed in inside the app, it uses the shared [src/client/i18n/useLanguagePersistence.ts](https://github.com/werreour/daymerit/blob/main/src/client/i18n/useLanguagePersistence.ts) hook (shared with Settings) to serialize `PATCH /api/profile` saves, revert on failure, and surface a `role="alert"` save-error notice in the guide.
- **Walkthrough video player** ([src/client/assistant/WalkthroughPlayer.tsx](https://github.com/werreour/daymerit/blob/main/src/client/assistant/WalkthroughPlayer.tsx), [src/client/assistant/useWalkthroughPlayer.ts](https://github.com/werreour/daymerit/blob/main/src/client/assistant/useWalkthroughPlayer.ts), and [src/client/assistant/video-blob.ts](https://github.com/werreour/daymerit/blob/main/src/client/assistant/video-blob.ts)): Displays content-addressed WebP cover images and chapter markers defined in [src/shared/connect-media.ts](https://github.com/werreour/daymerit/blob/main/src/shared/connect-media.ts) for `ChatGPT`, `Grok`, and `Claude`. Clicking play downloads the fingerprinted MP4 from `public/connect-media/` (tracked in Git LFS) into a local `blob:` URL (permitted by `media-src 'self' blob:`) managed by a per-source reference-counted retain/release lifecycle (so only active player sources stay allocated and released or unmounted blob URLs are revoked), ensuring seeking and chapter jumps work reliably without HTTP range requests, starting at 10% volume with automatic muted fallback if the browser blocks unmuted playback.

## Point Targets and Proportional Progress

- Users configure one point target period (`day`, `week`, or `month`) and decimal point value (`0.01..100000`, step `0.01`) in **Settings → Point target** (`src/client/settings/TargetSettings.tsx`), persisted via `PATCH /api/profile`. Accounts without a saved target use `20` points per `day` (`usesDefaultTarget: true`).
- `dailyTarget()` and `periodTarget()` (`src/shared/targets.ts`) scale the chosen period proportionally across all views using **actual UTC calendar month lengths** (28, 29, 30, or 31 days): daily targets multiply by the day count, weekly targets divide by `7` per day, and monthly targets divide by that month's exact day count so weeks crossing a month boundary split proportionally across both months.
- [src/client/calendar/PeriodViews.tsx](https://github.com/werreour/daymerit/blob/main/src/client/calendar/PeriodViews.tsx) displays the scaled period target in the stats panel and draws per-day target lines on the week chart.

## Safe Markdown Rendering and Client-Side ZIP Export

- **Markdown ([src/client/ui/Markdown.tsx](https://github.com/werreour/daymerit/blob/main/src/client/ui/Markdown.tsx))**: Renders scoring guide notes, rule criteria, and activity details via `marked` (GFM enabled) sanitized through `DOMPurify` with an explicit tag allowlist (`p`, headings, lists, tables, code, links, etc.), `ALLOWED_ATTR: ['href', 'title', 'start']`, `ALLOW_DATA_ATTR: false`, and `ALLOW_ARIA_ATTR: false`. Every `a[href]` is verified to allow only `https:`, `mailto:`, or same-origin URLs and forced to `target="_blank" rel="noopener noreferrer"`.
- **Client-side ZIP export ([src/client/settings/data-export.ts](https://github.com/werreour/daymerit/blob/main/src/client/settings/data-export.ts))**: Assembles `daymerit-YYYY-MM-DD.zip` entirely in the browser using `fflate` (`zipSync`, store level 0) with `README.md`, `account.md` (including the account's point target and `usesDefaultTarget` flag), `scoring-guide.md`, and `days/YYYY-MM-DD.md` files. It walks `/api/events` in 100-item keyset pages pinned to one `snapshot` and `If-Daymerit-Account`, retries `429` responses up to 3 times honoring `Retry-After`, re-checks profile ID, target settings, guide version, and event snapshot at the end to guarantee a consistent archive, and caps total text at 25,000,000 characters and 20,000 pages.
