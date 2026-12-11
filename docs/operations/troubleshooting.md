---
title: Troubleshooting
description: Diagnosis and fixes for common self-hosting, deployment, email delivery, Telegram webhook, OAuth/MCP, and Service Worker issues.
---

Use this guide to diagnose the most common configuration, runtime, and browser issues in Daymerit.

## Deployment and preflight errors

### `Custom domain route must match PUBLIC_URL.`

- **Cause**: Either `wrangler.jsonc`'s `routes[0].pattern` does not match `PUBLIC_URL` in `.env.production` (during `npm run preflight`), or it does not match `DEFAULT_PUBLIC_URL` in [src/shared/config.ts](https://github.com/werreour/daymerit/blob/main/src/shared/config.ts) (during `npm run check:config`, which is invoked by `npm run quality` and `npm run deploy`).
- **Fix**: Update **both** `routes[0].pattern` in `wrangler.jsonc` and `DEFAULT_PUBLIC_URL` in `src/shared/config.ts` (plus `PUBLIC_URL` in `.env.production`) so all three agree on your HTTPS custom domain.

### `workers.dev and preview URLs must remain disabled.` or `Only API and protocol endpoints may invoke the Worker before static assets.`

- **Cause**: `wrangler.jsonc` changed `workers_dev`, `preview_urls`, or `assets.run_worker_first`.
- **Fix**: Keep `"workers_dev": false`, `"preview_urls": false`, and `"run_worker_first": ["/api/*", "/webhook", "/mcp", "/shortcuts/message", "/oauth/*", "/.well-known/*"]`.

### `Missing production configuration: TELEGRAM_BOT_TOKEN` (or `XAI_API_KEY` / `PASSWORD_PEPPER`)

- **Cause**: `npm run preflight` and `npm run deploy` require `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `XAI_API_KEY`, and a 32+ character `PASSWORD_PEPPER` in `.env.production`, even if you only plan to use email sign-in.
- **Fix**: Fill all four required keys in `.env.production` (with a real random `PASSWORD_PEPPER` that does not start with `replace-` or `change-me`). If you intentionally omit Telegram/xAI, deploy manually with `wrangler` rather than `npm run deploy`.

### `npm run deploy` fails during Playwright tests

- **Cause**: `npm run deploy` executes `npm run quality`, which runs `playwright test`. Chromium is not installed on the machine, or hardcoded brand/support assertions broke after rebranding.
- **Fix**: Install Chromium (`npx playwright install --with-deps chromium`). If you changed sender or support wording, review the corresponding test assertions listed in the [Self-Hosting Quickstart](../self-hosting/quickstart.md).

### `The custom domain is deployed, but this resolver has not refreshed DNS yet.`

- **Cause**: Cloudflare just attached your custom domain and local DNS has not propagated yet when `deploy.ts` probed `POST <PUBLIC_URL>/webhook`.
- **Fix**: Wait a minute and run `npm run webhook:setup` to verify `/webhook` and register the Telegram webhook without re-running the entire deploy.

## Email and authentication issues

### `Email delivery is not configured.` or `Could not send email. Please try again.` (`503`)

- **Cause**: Neither `RESEND_API_KEY` nor a `send_email` (`EMAIL`) binding is configured in production, `EMAIL_FROM` is malformed, or Resend rejected the request (unverified sending subdomain, wrong sender domain for a subdomain-restricted API key, or timeout > 10s).
- **Fix**: Verify your Resend sending subdomain DNS records, ensure `EMAIL_FROM` uses an address on that exact subdomain, and verify `RESEND_API_KEY` is valid. See [Email Delivery](../self-hosting/email-delivery.md).

### Local `npm run dev` does not send emails to my inbox

- **Cause**: Expected behavior. Both `npm run dev` and `npm run dev:test` force `EMAIL_PREVIEW=true` on `127.0.0.1` so local runs never send external mail.
- **Fix**: Read captured verification/reset links at `http://127.0.0.1:8766/api/auth/email-preview` (or port `8767` for `dev:test`).

### `Sign in again before changing linked accounts.` or `Sign in again before deleting your account.` (`401`)

- **Cause**: Sensitive account operations (`POST /api/account/email`, `POST /api/account/email/change`, `DELETE /api/account/email`, `POST /api/account/telegram`, `DELETE /api/account/telegram`, `POST /api/account/shortcut`, `DELETE /api/account`, and completing `attach` or `change_email` links) require a session approved within the last **15 minutes** (`RECENT_AUTH_SECONDS = 900`).
- **Fix**: Sign out and sign back in, then retry the account action.

### `This Telegram account already has a calendar.` (`409`)

- **Cause**: Both the signed-in email account and the Telegram account already contain non-empty data (events, bot turns/threads, active OAuth grants, rubric `version > 1`, or a saved custom point target in `user_targets`). Daymerit does not merge two populated calendars.
- **Fix**: Sign in directly with Telegram and attach an unused email in Settings, or keep the two accounts separate.

## Telegram bot issues

### `This bot has an active webhook. Local polling cannot run alongside it.`

- **Cause**: `npm run bot:dev` detected a webhook configured on the bot token in `.env`.
- **Fix**: Use a dedicated BotFather development bot for local polling; never point `bot:dev` at a production bot token.

### Bot stops replying or replies with rate-limit / failure messages

- **Cause**: Per-sender D1 rate limits (`12/60s` for scoring, `30/60s` for control), xAI API failure/timeout (`60s`), turn processing window exceeded (`90s`), execution budget exceeded (`8` steps / `16` tool calls / `150,000` state bytes), or `read_rubric` exceeded `64,000` bytes.
- **Fix**: Check Cloudflare Worker logs (`npx wrangler tail`). Inspect `telegram_deliveries` for updates marked `failed` after 3 attempts. If a user's scoring guide exceeds `64,000` bytes for Telegram tools, shorten it in the web app or via MCP.

## Apple Shortcuts & Siri issues

### `POST /shortcuts/message` returns `401`, `429`, or `503`

- **`401` (`WWW-Authenticate: Bearer realm="daymerit-shortcuts"`)**: The token was rotated or revoked (including mid-turn), a password reset cleared `shortcut_tokens`, the `Authorization` header does not match `Bearer dm_sc_<43-chars>`, or the account has an unverified `account_emails` row. Regenerate the token in **Connections → Apple Shortcuts & Siri** (and verify any attached email) then update the Shortcut's header.
- **`429`**: Another Shortcut turn is still holding the 95-second single-turn concurrency lease (`Retry-After: 5`), or the IP/per-user rate limit (`12/60s`, `60/3600s`, `240/86400s`) was exceeded. Wait for `Retry-After` and retry.
- **`503` (`Assistant is not configured.`)**: `XAI_API_KEY` is not set on the Worker (expected in `npm run dev:test`). Configure `XAI_API_KEY` in `.env` (local Wrangler) or `.env.production` (production).

## MCP and OAuth issues

### `401` on `POST /mcp` or `400 invalid_grant` (`Refresh token replay detected.`)

- **Cause**: Access tokens expire after 1 hour (`3,600`s) and require `resource = <origin>/mcp`. Refresh tokens are single-use and rotate on every refresh; if an MCP client retries a refresh with an old token (e.g., two parallel refresh requests), Daymerit revokes the entire grant for safety.
- **Fix**: Re-authorize the assistant in its MCP connector settings so it completes a fresh OAuth PKCE flow. Also confirm the account's email is verified (`accountVerifiedForConnections`).

### `403` JSON-RPC error `-32003` (`Additional permission is required.`)

- **Cause**: The OAuth grant only includes `calendar:read`, and the assistant attempted a write tool (`set_point_target`, `create_event`, `update_event`, `delete_event`, `update_scoring_guide`). Grant scopes cannot be widened via refresh tokens.
- **Fix**: Re-authorize the assistant requesting both `calendar:read` and `calendar:write`.

## Browser and Service Worker issues

### Browser appears stuck on an old build or blank shell

- **Cause**: Stale or partially evicted Cache Storage (`daymerit-shell-*`) or an older Service Worker controller.
- **Fix**: Navigate to `<PUBLIC_URL>/?reset-sw=1`. This routes through `/sw-update.html`, unregisters `/` Service Workers, clears `daymerit-shell-*` caches, installs and verifies the fresh build inside `/sw-update.html` under a cross-tab reset lock, and returns cleanly to the target route.

### `409` (`Calendar changed. Refresh and try again.` or `The signed-in account changed.`)

- **Cause**: An activity, scoring guide, point target, or active browser session changed in another tab, Telegram, or an MCP client while paginating or exporting.
- **Fix**: Refresh the page and retry the edit or ZIP export.

## Fork configuration checklist

Public-origin and source-link assertions derive from `DEFAULT_PUBLIC_URL` and `SOURCE_URL` automatically. Review legal and mail assertions if changing support or sender wording, and update source references in `tests/documentation.test.ts` when moving documentation links. Documentation publishing needs your own `DOCS_SITE_URL`, source/edit links in `docs-site/astro.config.mjs`, and optionally `PR_CI_APPROVER` (the repository owner by default). Use a root documentation origin, such as a custom subdomain. Before deployment, use a clean shell: exported environment variables take precedence over `.env.production`. The helper applies migrations non-interactively and does not guarantee email delivery configuration.
