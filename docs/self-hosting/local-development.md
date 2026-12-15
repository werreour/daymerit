---
title: Local Development
description: Running Daymerit locally with the isolated preview server, local Wrangler D1 runtime, and Telegram polling helper.
---

Daymerit offers two local run modes depending on whether you are working on the UI/API without external credentials or testing the full Cloudflare Wrangler + Telegram workflow.

## Option 1: Isolated In-Memory Preview (`npm run dev:test`)

This local demo uses simulated services. The [deployed preview](../deployment/preview.md) uses live integrations and resets its own database on each successful release.

The fastest way to run the application locally requires **no `.env` file, no Cloudflare login, no Resend key, no Telegram bot, and no xAI key**:

```bash
npm run build
npm run dev:test
```

[tests/server/index.ts](https://github.com/werreour/daymerit/blob/main/tests/server/index.ts) runs the Worker handlers (`src/server/worker-handlers.ts`) inside Node via `@hono/node-server` on `http://127.0.0.1:8767` (override with `PORT`). This skips the WebAssembly and font warm-up in `src/server/worker.ts`. Use the Wrangler setup below to exercise PNG rendering.

- Uses an isolated in-memory SQLite database migrated through all `migrations/*.sql` files.
- Uses in-memory rate-limit bindings matching the three Cloudflare native burst bindings.
- Enables `EMAIL_PREVIEW=true`, storing verification/reset emails in memory at `GET /api/auth/email-preview`.
- Provides an opt-in synthetic Telegram fixture account (`x-preview-fixture: true` header) with sample activities and scoring rules.
- Replicates Cloudflare Workers Assets canonical HTML redirects (`308` from `/index.html` to `/`, `/terms.html` to `/terms`, etc.) and `public/_headers`.
- Leaves `XAI_API_KEY` unset, so creating, regenerating, and revoking Apple Shortcuts tokens work in Connections while `POST /shortcuts/message` with a valid token returns `503`. The full message turn (with mocked xAI) is covered by `tests/shortcuts.test.ts`, or you can test against real xAI using `npm run dev` with `XAI_API_KEY` in `.env`.

Both test accounts use the password `Daymerit-preview-123`.

- `demo@daymerit.test` has 20 sample activities in the current UTC month.
- `mobile@daymerit.test` starts with no activities or connections for testing First day.

Restarting the server recreates both accounts. First day preferences stay in browser storage, so use Settings to replay the tour.

Playwright E2E tests (`npm run test:e2e`) automatically start `npm run build && npm run dev:test` on port `8770`.

### Operator report preview

Run `npm run dev:stats` and open `http://127.0.0.1:8767/__fixtures/stats`. Only this opt-in local process offers the synthetic Telegram owner session. Both the D1 records and the Cloudflare responses are simulated. No live token is needed.

## Option 2: Local Wrangler + D1 Runtime (`npm run dev`)

To test against Wrangler's local D1 runtime and local environment variables:

```bash
npm run dev
```

This runs the `dev` script in [package.json](https://github.com/werreour/daymerit/blob/main/package.json):

```bash
npm run build \
  && wrangler d1 migrations apply DB --local \
  && wrangler dev --local --port 8766 --infer-origin-from-routes=false \
     --env-file .env --var EMAIL_PREVIEW:true --var PUBLIC_URL:http://127.0.0.1:8766
```

Key behaviors of `npm run dev`:

- Builds the application in `dist/` via `tsx scripts/build/app.ts`. Restart `npm run dev` after client edits. Build `docs-site/dist/` separately with `npm run docs:build`.
- Applies all D1 migrations locally to `.wrangler/state/`. The local binding now uses a placeholder UUID. If an older local calendar appears empty after upgrading, preserve the old state and export the previous local database before importing into the new one. Remote databases are unaffected.
- Forces `EMAIL_PREVIEW=true` and `PUBLIC_URL=http://127.0.0.1:8766` so local testing never sends real emails.
- Loads your local `.env` file (create one with your development `PASSWORD_PEPPER`, and optionally dev Telegram + xAI credentials). Never commit `.env`.

Wrangler uses the configured queue bindings locally. The isolated `npm run dev:test` HTTP harness omits both queue bindings and the deployment environment, so mail and Telegram scoring run inline with test doubles. This harness cannot reproduce delayed delivery. Use `tests/background-delivery.test.ts`, `tests/mail-recovery.test.ts` and `tests/identity-workflows.test.ts` to exercise queue handoff, redelivery and recovery.

### Local report with live Cloudflare metrics

Use `npm run dev` for persistent local D1 and normal sign-in. Local development reads `.env`. The alternate filename `.production.env` is ignored by Git as a precaution and is never loaded automatically. Open `http://127.0.0.1:8766/stats` after signing in. The local database starts empty. No sample account, automatic owner login or product data is created.

Set `STATS_ACCOUNT_ID` in the ignored `.env` to the top-level `id` from the local owner's `/api/profile`. This authorizes an existing account and enables product counters. Local email registrations receive independent IDs. For live Cloudflare aggregates, set the four `CF_ANALYTICS_*` bindings shown in `.env.example`. Use the read-only API token, Cloudflare account ID, Worker name and D1 database ID. D1 metrics come from the GraphQL Analytics API. The application database binding stays local.

Restart Wrangler after editing `.env`. Run `npm run check:analytics` for a read-only token and query check in Node across all three periods. Then run `npm run dev`, sign in as the local stats owner and check the Worker and D1 panels at `/stats` for all three periods. The `npm run dev:stats` fixture simulates Cloudflare responses. With this project’s compatibility settings, the Worker rejects `redirect: 'error'` before sending a request, even when the same query works in Node. Keep `redirect: 'manual'` for analytics requests. Keep production credentials separate. The GitHub Deploy workflow uses its environment secrets.

### Minimal Local `.env`

```bash
PASSWORD_PEPPER=replace-with-local-dev-pepper-at-least-32-chars
TELEGRAM_BOT_TOKEN=123456789:your_dev_bot_token
TELEGRAM_BOT_USERNAME=your_dev_bot
TELEGRAM_WEBHOOK_SECRET=replace-with-local-webhook-secret-32-to-256-chars
XAI_API_KEY=xai-your-dev-key
```

> Use a **dedicated development Telegram bot** for local work. Never point local polling at your production bot token.

## Running the Local Telegram Bot (`npm run bot:dev`)

Voice messages and audio attachments use the same `XAI_API_KEY` as chat. Both local polling and deployed Workers send audio to xAI for automatic language detection and transcription. For a short recording in a different language from the account, the bot may request a second transcription and compare the results. Testing a real recording incurs API usage. Use synthetic recordings with a dedicated development bot.

Because Telegram cannot push webhooks directly to `127.0.0.1`, [scripts/dev/telegram.ts](https://github.com/werreour/daymerit/blob/main/scripts/dev/telegram.ts) long-polls `getUpdates` from Telegram and forwards each update as a signed `POST /webhook` request to your local Wrangler server:

```bash
npm run bot:dev
```

Built-in safety checks in `scripts/dev/telegram.ts`:

- Rejects placeholder values starting with `replace-` or `change-me` before making any network call.
- Validates `TELEGRAM_WEBHOOK_SECRET` matches `/^[A-Za-z0-9_-]{32,256}$/`.
- Calls `getMe` to confirm `TELEGRAM_BOT_USERNAME` matches `TELEGRAM_BOT_TOKEN`.
- Calls `getWebhookInfo` and **refuses to start** if the bot has an active webhook URL (preventing accidental polling of a production bot).
- Acquires a PID lock file (`.telegram-auth-<hash>.lock`) and stores the last processed update offset in `.telegram-auth-<hash>` (both ignored by Git and blocked by `scan:publication`).
- Forwards updates to `${AUTH_API_URL || 'http://127.0.0.1:8766'}/webhook` with `X-Telegram-Bot-Api-Secret-Token` and a 120-second timeout.
- Stops immediately on Telegram HTTP `409` if another poller is running against the same bot.

## Useful Local Commands

| Command                                   | Purpose                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                           | Bundle client JS, inline Linaria CSS, prerender `landing.html`, copy fingerprinted media, fingerprint `password-strength-*.js`, and generate `version.json` and `sw.js` into `dist/`. |
| `npm run format` / `npm run format:check` | Format or check formatting with Prettier.                                                                                                                                             |
| `npm run lint`                            | Run ESLint and static layer/cycle verification (`scripts/checks/architecture.ts`).                                                                                                    |
| `npm run lint:docs`                       | Lint Markdown files (`README.md`, `AGENTS.md`, `docs/**/*.md`) with `markdownlint-cli2`.                                                                                              |
| `npm run typecheck`                       | Type-check main codebase (`tsconfig.json`) and service worker (`src/sw/tsconfig.json`).                                                                                               |
| `npm run check:config`                    | Validate the local bindings and placeholder route in `wrangler.jsonc`, disabled `workers.dev`/preview URLs, and native rate-limit bindings.                                           |
| `npm test`                                | Run isolated Vitest suites in `tests/*.test.ts`.                                                                                                                                      |
| `npm run test:e2e`                        | Run Playwright desktop and mobile suites in `tests/e2e/*.spec.ts`.                                                                                                                    |
| `npm run quality`                         | Run all checks above in sequence.                                                                                                                                                     |
| `npm run scan:publication`                | Scan tracked files, untracked non-ignored files, `dist/` and `docs-site/dist/`, and Git history for forbidden paths or secrets.                                                       |

## Build Pipeline Notes

[scripts/build/app.ts](https://github.com/werreour/daymerit/blob/main/scripts/build/app.ts) performs six deterministic steps:

1. Recreates `dist/`.
2. Builds `theme/init.ts` as a standalone script and bundles `app.tsx`, `landing/index.tsx`, `connect-page.ts`, `sw/browser/update.ts`, and `password-strength.ts` with esbuild + `@wyw-in-js/esbuild` (Linaria).
3. Content-hashes `password-strength.js` to `password-strength-<16-hex>.js` and rewrites its dynamic import inside `dist/app.js`.
4. Inlines the extracted Linaria CSS directly into `dist/index.html` and `dist/connect.html` (`<style id="app-styles">`), injects favicon links and `<!-- connect-preloads -->` (for the default walkthrough WebP cover), prerenders `dist/landing.html` via `src/client/landing/prerender.tsx`, verifies SHA-256 filename hashes and copies fingerprinted `public/landing-media/` and `public/connect-media/` assets, publishes the local Onest and Caveat WOFF2 subsets and licenses from the two `@fontsource-variable` npm packages under fingerprinted names, and copies `terms.html`, `privacy.html`, `_headers`, `sw-update.html`, and `PUBLIC_ASSETS`.
5. Hashes the public files in `dist/`, then bundles the service worker with a sorted SHA-256 manifest and a placeholder for the generation.
6. Hashes that bundle to obtain `buildId`, substitutes it into `dist/sw.js` and writes it to `dist/version.json`.
