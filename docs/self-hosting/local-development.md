---
title: Local Development
description: Running Daymerit locally with the isolated preview server, local Wrangler D1 runtime, and Telegram polling helper.
---

Daymerit offers two local run modes depending on whether you are working on the UI/API without external credentials or testing the full Cloudflare Wrangler + Telegram workflow.

## Option 1: Isolated In-Memory Preview (`npm run dev:test`)

This local demo uses simulated services. The [deployed preview](../deployment/preview.md) uses live integrations. Activating `app` or `all` clears preview application data. Standalone `site` and `stats` releases preserve it.

The fastest way to run the application locally requires **no `.env` file, no Cloudflare login, no Resend key, no Telegram bot, and no xAI key**:

```bash
npm run dev:demo
```

[tests/server/index.ts](https://github.com/werreour/daymerit/blob/main/tests/server/index.ts) runs the Worker handlers (`src/server/worker-handlers.ts`) inside Node via `@hono/node-server` on `http://127.0.0.1:8767` (override with `PORT`). This skips the WebAssembly and font warm-up in `src/server/worker.ts`. Use the Wrangler setup below to exercise PNG rendering.

- Uses an isolated in-memory SQLite database migrated through all `migrations/*.sql` files.
- Uses in-memory rate-limit bindings matching the three Cloudflare native burst bindings.
- Enables `EMAIL_PREVIEW=true`, storing verification/reset emails in memory at `GET /api/auth/email-preview`.
- Provides an opt-in synthetic Telegram fixture account (`x-preview-fixture: true` header) with sample activities and scoring rules.
- Replicates Cloudflare Workers Assets canonical HTML redirects (`308` from `/index.html` to `/`, `/terms.html` to `/terms`, etc.) and `public/_headers`.
- Leaves `XAI_API_KEY` unset, so creating, regenerating, and revoking Apple Shortcuts tokens work in Connections while `POST /shortcuts/message` with a valid token returns `503`. The full message turn (with mocked xAI) is covered by `tests/api/shortcuts.test.ts`, or you can test against real xAI using `npm run dev` with `XAI_API_KEY` in `.env`.

The two calendar test accounts use the password `Daymerit-preview-123`.

- `demo@daymerit.test` has 20 sample activities in the current UTC month.
- `mobile@daymerit.test` starts with no activities or connections for testing First day.

Restarting the server recreates both accounts. First day preferences stay in browser storage, so use Settings to replay the tour.

Playwright E2E tests (`npm run test:e2e`) automatically start `npm run build && npm run dev:test` on port `8770`.

### Operator report preview

The demo serves the calendar on port 8767, the independent information site on 8768 and the dashboard on 8769. Open `http://127.0.0.1:8769/` and use the synthetic login `owner@daymerit.test` with the same demo password. Use `npm run dev:stats` to include synthetic usage and simulated Cloudflare reports. The calendar session cannot open the dashboard.

To choose a different base port, build with `PUBLIC_URL` set to the loopback origin at that port and `INFO_URL` at the next port. Run `PORT=<base> npm run dev:test`. The dashboard uses the base port plus two.

For the persistent Wrangler setup below, run `npm run dev:site` in a second terminal alongside `npm run dev`. This serves the public site on port 8768 and points its links to the app on port 8766. Use the isolated demo for dashboard testing.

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

- Builds the application in `dist/` via `tsx scripts/build/app.ts`. Restart `npm run dev` after client or prompt edits. The isolated server (`npm run dev:test`) and the opt-in live scoring check (`npm run test:scoring`) also rebuild prompts on startup. Build `docs-site/dist/` separately with `npm run docs:build`.
- Applies all D1 migrations locally to `.wrangler/state/`. The local binding now uses a placeholder UUID. If an older local calendar appears empty after upgrading, preserve the old state and export the previous local database before importing into the new one. Remote databases are unaffected.
- Forces `EMAIL_PREVIEW=true` and `PUBLIC_URL=http://127.0.0.1:8766` so local testing never sends real emails.
- Loads your local `.env` file (create one with your development `PASSWORD_PEPPER`, and optionally dev Telegram + xAI credentials). Never commit `.env`.

Wrangler uses the configured queue bindings locally. The isolated `npm run dev:test` HTTP harness omits both queue bindings and the deployment environment, so mail and Telegram scoring run inline with test doubles. This harness cannot reproduce delayed delivery. Use `tests/messengers/background-delivery.test.ts`, `tests/api/mail-recovery.test.ts` and `tests/api/identity-workflows.test.ts` to exercise queue handoff, redelivery and recovery.

### Checking live infrastructure configuration

Use the isolated dashboard above for UI work. An authorized operator can check a dedicated read-only reporting token with `npm run check:analytics`. It reads local configuration and contacts Cloudflare. Keep live credentials out of the demo and routine tests.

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

Voice messages use the same `XAI_API_KEY` as chat. Both local polling and deployed Workers send each valid recording to xAI twice in parallel. One request detects the language and the other uses the voice preference or account language. If either pass returns text, one router call compares both results and favors the preferred language when both make sense. These calls incur API usage even during local testing. Use synthetic recordings with a dedicated development bot.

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

## Local Discord bot

1. Create a dedicated test application in the [Discord Developer Portal](https://discord.com/developers/applications). Enable User Install with `applications.commands` and Guild Install with `bot` and `applications.commands`. Leave privileged Gateway intents off. Open the **Install Link** from the Installation page and choose **Add to My Apps**. A personal install supports commands and ordinary DMs without a shared server. To open the conversation, visit `https://discord.com/users/<application_id>` and choose **Message**.
2. In the ignored `.env` file, set `DISCORD_APPLICATION_ID` and `DISCORD_PUBLIC_KEY` from General Information and `DISCORD_BOT_TOKEN` from Bot. Set `XAI_API_KEY` for conversation and voice. Keep the bot token private.
3. Run `npm run dev` to build the app, apply local migrations and start Wrangler on port 8766. Install `cloudflared` and run `npm run discord:dev` in another terminal. Use the temporary HTTPS URL followed by `/webhook/discord` as the **Interactions Endpoint URL** in General Information. Save it again after restarting the tunnel.
4. Under **OAuth2 → Redirects**, add `http://127.0.0.1:8766/api/auth/discord/callback`. Use the same host when opening Daymerit. Daymerit uses S256 PKCE without a client secret. If Discord rejects the exchange, check the exact redirect URI and the Public Client setting. Run `npm run discord:commands` for the local test application to register the private `/start`, `/merge` and `/unlink` commands. Run it again when the command list changes.
5. For an existing calendar, sign in first and select **Connections → Messengers → Discord → Connect**. For a new calendar, choose **Continue with Discord** at sign-in. Authorize the app in Discord. Daymerit requests identity and personal command installation using OAuth2 with PKCE. The original window updates automatically. Complete any registration terms there.
6. Reopen **Connections → Messengers → Discord → Open** and choose **Message**. In the DM, type `/`, select Daymerit’s `/start` from the command list and submit it. Wait for confirmation before sending text or voice. Plain text cannot wake a sleeping bot. After 15 minutes without a new message, use **Resume conversation** or `/start` before sending more. Messages sent during the pause are ignored. Starting from the bot and accepting the terms before linking will create a separate account.

## Local WhatsApp test number

Use a dedicated Meta test app and test recipient. The WhatsApp adapter stays disabled until all six WhatsApp fields and `XAI_API_KEY` are set in the ignored `.env` file. Keep the token and app secret private.

1. Fill in `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_BUSINESS_ACCOUNT_ID` and `WHATSAPP_PHONE_NUMBER_ID` from Meta. Put the test sender's international number, digits only, in `WHATSAPP_PHONE_NUMBER`. The ID and the phone number are separate values. Add your own account as an allowed test recipient in Meta.
2. Generate a random verification token of at least 32 characters and save it as `WHATSAPP_VERIFY_TOKEN`. Use the same value in Meta's webhook setup.
3. Start `npm run dev`. Install `cloudflared` and run `npm run whatsapp:dev` in another terminal. It opens a temporary HTTPS tunnel to the dedicated loopback listener on port 8768. Keep port 8766 private because it serves local email previews.
4. Configure the test app's WhatsApp callback using the tunnel URL followed by `/webhook/whatsapp`. Subscribe to `messages` and connect the app to the test WhatsApp Business Account. After each tunnel restart, update the callback URL in Meta, verify it again with the same verification token and check the `messages` subscription. A change of URL alone does not require a new access token.
5. To reuse an existing local calendar, sign in first, then open **Connections → Messengers → WhatsApp → Connect**. Open WhatsApp, send the prefilled message and approve the request. Accepting registration in a new chat creates a separate calendar.

For a new WhatsApp-only account, send a message to the bot. Choose **🌐 Language** to read the registration prompt in your language before accepting. Your selection sets the initial account language. Terms and Privacy remain in English.

The signed webhook reaches local Wrangler. Replies and voice processing use live Meta and xAI services. Calendar links use the local public URL, which only works on the development machine. Stop the tunnel with Ctrl+C and remove the temporary callback in Meta after testing.

For repeated tests, use a dedicated Employee system user with access limited to the test app and its WhatsApp assets. Request `whatsapp_business_messaging` and `whatsapp_business_management`. Check the token expiration when issuing it. Replace expired or revoked tokens in `.env` and restart the Worker.

Send `/help` from the allowed recipient and check for a reply in WhatsApp. For an unlinked number, the registration prompt confirms delivery. Leave it unanswered if you plan to link an existing calendar.

- Run `npm run whatsapp:health` for a read-only check. A test account can report `BLOCKED` for business-initiated sends while replies to incoming messages still work.
- For `Messenger delivery failed` or `WhatsApp typing rejected` with code `10`, check the system user's permissions on **both** the test WhatsApp account and the linked test messaging account. Template access alone does not allow sending. Meta may bundle sending with user management and payment information access on the linked account. Review that scope before granting it.
- `WhatsApp typing rejected` and `WhatsApp typing unavailable` indicate that the typing request failed. The bot still attempts to reply.
- For `WhatsApp delivery rejected`, Meta accepted the API call and reported failure later in a status webhook.

See the [account reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account) for the health check and error codes.

## Useful Local Commands

A direct local build reads `INFO_URL` and `APPLE_SHORTCUT_URL`. The release packager resolves the corresponding `PREVIEW_*` overrides before starting a preview build.

| Command                                   | Purpose                                                                                                                                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run build`                           | Bundle client JS, inline Linaria CSS, prerender the information site in `output/build/site/`, bundle the dashboard in `output/build/stats/`, copy fingerprinted media, fingerprint `password-strength-*.js`, and generate `version.json` and `sw.js` into `dist/`. |
| `npm run format` / `npm run format:check` | Format or check formatting with Prettier.                                                                                                                                                                                                                          |
| `npm run lint`                            | Run ESLint and static layer/cycle verification (`scripts/checks/architecture.ts`).                                                                                                                                                                                 |
| `npm run lint:docs`                       | Lint Markdown files (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/**/*.md`) with `markdownlint-cli2`.                                                                                                                                         |
| `npm run typecheck`                       | Type-check main codebase (`tsconfig.json`) and service worker (`src/sw/tsconfig.json`).                                                                                                                                                                            |
| `npm run check:config`                    | Validate all three local Wrangler files, including placeholder routes, bindings, asset paths, disabled preview URLs and rate limits.                                                                                                                               |
| `npm test`                                | Run isolated Vitest suites in `tests/**/*.test.ts`.                                                                                                                                                                                                                |
| `npm run test:e2e`                        | Run Playwright desktop and mobile suites in `tests/e2e/*.spec.ts`.                                                                                                                                                                                                 |
| `npm run quality`                         | Run all checks above in sequence.                                                                                                                                                                                                                                  |
| `npm run scan:publication`                | Scan tracked files, untracked non-ignored files, `dist/` and `docs-site/dist/`, and Git history for forbidden paths or secrets.                                                                                                                                    |

## Build Pipeline Notes

`npm run build:app` emits `dist/` with the app shell, hashed password dictionary, connection media and fingerprinted service worker. The browser checks `version.json` against its active generation.

`npm run build:site` prerenders the English landing page, embeds the legal notices and copies site media into `output/build/site/`. `npm run build:stats` emits the English dashboard in `output/build/stats/`. Neither registers a service worker. Each output includes its own inline CSS. `npm run build` runs all three.
