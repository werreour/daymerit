---
title: Configuration
description: Reference for Cloudflare Worker bindings, environment variables, secrets, and source constants in Daymerit.
---

Daymerit splits configuration across three places: Cloudflare bindings in [wrangler.jsonc](https://github.com/werreour/daymerit/blob/main/wrangler.jsonc), runtime secrets/variables loaded from `.env.production` (or `.env` in local development), and compile-time constants in [src/shared/config.ts](https://github.com/werreour/daymerit/blob/main/src/shared/config.ts).

## Worker Bindings (`wrangler.jsonc`)

The Worker type contract in [src/server/core/types.ts](https://github.com/werreour/daymerit/blob/main/src/server/core/types.ts) and the validator in [scripts/release/worker-config.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/worker-config.ts) enforce strict binding names and security settings.

### Bindings You Must Preserve

| Setting                          | Required Value                                                                                      | Why                                                                                                                                                                             |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `d1_databases[0].binding`        | `"DB"`                                                                                              | Used by Drizzle client and raw D1 batches across `src/server/`.                                                                                                                 |
| `d1_databases[0].migrations_dir` | `"migrations"`                                                                                      | Authoritative ordered schema history.                                                                                                                                           |
| `assets.directory`               | `"./dist"`                                                                                          | Output of `npm run build`.                                                                                                                                                      |
| `assets.binding`                 | `"ASSETS"`                                                                                          | Fallback asset fetcher in `src/server/routes.ts`.                                                                                                                               |
| `assets.run_worker_first`        | `["/api/*", "/webhook", "/mcp", "/shortcuts/message", "/oauth/*", "/.well-known/*"]`                | Exact 6-path list validated by `checkWorkerConfig()`. Static assets bypass Worker execution.                                                                                    |
| `workers_dev`                    | `false`                                                                                             | Validated by `checkWorkerConfig()` so the Worker is never exposed on `*.workers.dev`.                                                                                           |
| `preview_urls`                   | `false`                                                                                             | Validated by `checkWorkerConfig()` so Cloudflare preview URLs remain disabled.                                                                                                  |
| `ratelimits`                     | `RL_BURST_20M` (`2001`, 20/60s), `RL_BURST_60M` (`2002`, 60/60s), `RL_BURST_120M` (`2003`, 120/60s) | Exact binding names, `namespace_id` strings, limits, and periods are validated by `checkWorkerConfig()` and required at runtime by `src/server/http/middlewares/rate-limit.ts`. |

### Fields You Must Replace on a Fork

| Setting                         | Upstream Purpose                          | Self-Hosting Action                                                                                                                    |
| ------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                          | Upstream Worker name                      | Set to your own Worker name.                                                                                                           |
| `d1_databases[0].database_name` | Upstream D1 database name                 | Set to the database you created with `wrangler d1 create`.                                                                             |
| `d1_databases[0].database_id`   | Upstream D1 UUID                          | Replace with your own D1 UUID. Never point at the upstream UUID.                                                                       |
| `routes`                        | Custom domain route                       | Set `{ "pattern": "<your-host>", "custom_domain": true }` matching `PUBLIC_URL` and `DEFAULT_PUBLIC_URL`.                              |
| `send_email` (`EMAIL`)          | Optional Cloudflare Email Service binding | Remove this block for Resend-only deployments, or replace `allowed_sender_addresses` with your own verified Cloudflare sender address. |

## Environment Variables and Secrets

In production, `npm run deploy` reads `.env.production` and uploads the resolved key/value map via `npx wrangler secret bulk` ([scripts/release/deploy.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/deploy.ts)). Never commit `.env`, `.env.production`, or `.dev.vars`.

| Variable                  | Required by `deploy`/`preflight`              | Default                                     | Purpose and Constraints                                                                                                                                                                                                                                                                                       |
| ------------------------- | --------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`              | Optional (falls back to `DEFAULT_PUBLIC_URL`) | `DEFAULT_PUBLIC_URL`                        | Must be an `https://` origin with no path, query, fragment, or credentials (`publicOrigin()` in `src/shared/config.ts`). Hostname must match `wrangler.jsonc` `routes[].pattern`. Used for verification email links, Telegram bot change links, Apple Shortcuts response `links`, and webhook setup.          |
| `PASSWORD_PEPPER`         | Yes                                           | None                                        | Server-side HMAC-SHA256 secret used to wrap client PBKDF2 proofs (`wrapClientHash`) and derive decoy salts (`decoySalt`). Must be at least 32 random characters and not start with `replace-` or `change-me`. **Must stay stable**: changing it breaks all existing email logins until users reset passwords. |
| `TELEGRAM_BOT_TOKEN`      | Yes                                           | None                                        | BotFather API token. Verified against `TELEGRAM_BOT_USERNAME` via `getMe` before deployment.                                                                                                                                                                                                                  |
| `TELEGRAM_BOT_USERNAME`   | Yes                                           | None                                        | Bot username (leading `@` is stripped automatically). Used for `https://t.me/<username>?start=auth_<challenge>` links.                                                                                                                                                                                        |
| `TELEGRAM_WEBHOOK_SECRET` | Auto-generated if absent                      | Generated 32-byte base64url                 | Validated against `/^[A-Za-z0-9_-]{32,256}$/`. Sent by Telegram in `X-Telegram-Bot-Api-Secret-Token` and checked with constant-time hash comparison.                                                                                                                                                          |
| `XAI_API_KEY`             | Yes                                           | None                                        | Bearer token for `https://api.x.ai/v1/responses`.                                                                                                                                                                                                                                                             |
| `XAI_MODEL`               | No                                            | `grok-4.7`                                  | Primary scoring assistant model (invoked with `reasoning: { effort: 'low' }` and `store: false`).                                                                                                                                                                                                             |
| `XAI_ROUTER_MODEL`        | No                                            | `grok-4.20-0309-non-reasoning`              | Fast scope router and thread summarizer model (`store: false`).                                                                                                                                                                                                                                               |
| `EMAIL_FROM`              | Strongly recommended                          | `Daymerit <noreply@automation.daymerit.io>` | Sender header (`Name <email@domain>` or bare address). **Trap**: if omitted, `deploy.ts` and `mail.ts` fall back to the upstream address, which will fail on your Resend account. Always set your own verified sender.                                                                                        |
| `RESEND_API_KEY`          | Recommended for email auth                    | `""`                                        | Sending-only Resend API key. Takes precedence over any `EMAIL` binding. **Trap**: `preflight.ts` does not fail if `RESEND_API_KEY` is empty, so verify it is set before deploying if you removed the `EMAIL` binding.                                                                                         |
| `EMAIL_PREVIEW`           | Forbidden in production                       | Unset                                       | Local-only flag (`"true"`). Rejected by `preflight.ts` in production and ignored at runtime unless the request hostname is `localhost` or `127.0.0.1`.                                                                                                                                                        |
| `AUTH_API_URL`            | Local dev only                                | `http://127.0.0.1:8766`                     | Target base URL used by `scripts/dev/telegram.ts` when forwarding polled updates to `/webhook`.                                                                                                                                                                                                               |

### Runtime vs Deployment Requirements

At runtime, the Worker can serve email-only accounts without Telegram or xAI credentials:

- `GET /api/auth/options` returns `{ email: true, telegram: false, whatsapp: false }` when `TELEGRAM_BOT_TOKEN` or `TELEGRAM_BOT_USERNAME` is unset.
- `POST /webhook` returns `403` without `TELEGRAM_WEBHOOK_SECRET` and `503` without `TELEGRAM_BOT_TOKEN` or `XAI_API_KEY`.
- `POST /shortcuts/message` returns `503` (`Assistant is not configured.`) without `XAI_API_KEY`.

However, the bundled `npm run preflight` and `npm run deploy` helpers intentionally treat `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `XAI_API_KEY`, and `PASSWORD_PEPPER` as required so full deployments cannot accidentally ship with a broken bot.

## Source Constants and Rebranding Traps

Because `npm run check:config` invokes `checkWorkerConfig(DEFAULT_PUBLIC_URL)` without loading `.env.production`, updating `.env.production` alone is not enough for a fork:

1. Update `DEFAULT_PUBLIC_URL` and `SOURCE_URL` in [src/shared/config.ts](https://github.com/werreour/daymerit/blob/main/src/shared/config.ts) to match your custom domain in `wrangler.jsonc` and your repository URL (`SOURCE_URL` populates the universal GitHub header links across Sign-in, Calendar, `/connect`, and `/landing`).
2. Update `EMAIL_FROM` in `.env.production` (and optionally the fallback in [src/server/use-cases/auth/mail.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/mail.ts) and [scripts/release/deploy.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/deploy.ts)).
3. Update operator contact, notice text, and the static inline GitHub header links in `public/terms.html` and `public/privacy.html`, plus `src/client/settings/SettingsDialog.tsx`, `src/client/settings/data-export.ts`, and `src/client/i18n/locales/*.json`, then adjust any matching assertions in `tests/`.

## Fork configuration checklist

Public-origin and source-link assertions derive from `DEFAULT_PUBLIC_URL` and `SOURCE_URL` automatically. Review legal and mail assertions if changing support or sender wording, and update source references in `tests/documentation.test.ts` when moving documentation links. Documentation publishing needs your own `DOCS_SITE_URL`, source/edit links in `docs-site/astro.config.mjs`, and optionally `PR_CI_APPROVER` (the repository owner by default). Use a root documentation origin, such as a custom subdomain. Before deployment, use a clean shell: exported environment variables take precedence over `.env.production`. The helper applies migrations non-interactively and does not guarantee email delivery configuration.
