---
title: Troubleshooting
description: Diagnosis and fixes for common self-hosting, deployment, email delivery, Telegram webhook, OAuth/MCP, and Service Worker issues.
---

Use this guide to diagnose the most common configuration, runtime, and browser issues in Daymerit.

## Deployment and preflight errors

If **Actions → Deploy** stopped, [find the last completed phase](../deployment/recovery.md) before starting another run. A successful **Quality** run only checks the application and can [publish documentation](../deployment/github-pages.md).

### Custom domain or public origin mismatch

- `Custom domain route must match PUBLIC_URL.` means the checked route and configured application origin disagree. `Invalid public origin or local email preview enabled.` means the Worker route differs from the derived target origin or `EMAIL_PREVIEW=true` is set.
- Set `PUBLIC_URL` to the production HTTPS origin for both targets, with no trailing slash. For preview the helper adds `preview.` itself and rejects an already prefixed origin. Remove the local mail preview flag.

### Release validation failed or incorrect Worker routing

- Check the last phase, issue code and field path. For `name` or `uuid` during D1 verification, [check the target database](../deployment/recovery.md#identify-the-failing-resource). The deploy command reports `Release validation failed` for schema errors. Standalone preflight may show a Zod error. Check `workers_dev`, `preview_urls` and `assets.run_worker_first` when troubleshooting routing.
- **Fix**: Keep `"workers_dev": false`, `"preview_urls": false`, and `"run_worker_first": ["/api/*", "/", "/webhook", "/webhook/whatsapp", "/webhook/discord", "/mcp", "/shortcuts/message", "/oauth/*", "/.well-known/*"]`.

### `Missing release setting: TELEGRAM_BOT_TOKEN` (or `XAI_API_KEY` / `PASSWORD_PEPPER`)

- The release helper requires both Telegram settings, `TELEGRAM_WEBHOOK_SECRET`, `XAI_API_KEY`, a stable 32+ character `PASSWORD_PEPPER` and both Resend settings. Preview requires additional [target settings](../self-hosting/configuration.md#release-and-preview-settings).
- Check [GitHub variable and secret placement](../deployment/environments.md). For example, `TELEGRAM_BOT_USERNAME` must be an environment variable. Storing it as a secret leaves the input empty. Replace placeholder values. Never print secrets to debug a deploy.

### Local dry run fails during Playwright tests

- **Cause**: `npm run release:dry-run` runs browser tests against its checked build. Chromium is not installed on the machine, or hardcoded brand/support assertions broke after rebranding.
- **Fix**: Install Chromium (`npx playwright install --with-deps chromium`). Check the [public build settings](../deployment/environments.md#repository-variables) if a domain or contact link is wrong.

### Domain lookup fails after deployment

- The helper first fetches `/version.json` on the target domain and checks the expected build. DNS delay can interrupt verification after a Worker upload. Later steps validate the Telegram webhook.
- Check DNS and the published build ID before retrying. For production only, `npm run webhook:setup` can verify and register the webhook once the expected build is live. This command does not finish a preview reset. A failed preview release requires a fresh verified preview deploy.

## Email and authentication issues

### Telegram sign-in or the bot asks for agreement

Returning users skip the agreement. For a new account, approve the browser in Telegram, then return to the same browser and select the checkbox on the registration screen. Reload an old tab to pick up the current release. If the ten-minute request has expired or the linked account has changed, start sign-in again. When registering directly in the bot, tap the agreement button and resend your activity.

### `Could not send email. Please try again.` (`503`, `MAIL_SEND_FAILED`)

- In deployed environments this error indicates a missing `MAIL_QUEUE` binding or a failed handoff. Check the producer, queue name and environment. Committed account notices and approved email changes can be recovered from the D1 outbox.
- If the request succeeded but mail is missing, inspect the consumer, queue backlog, dead letters and Workers Logs. Provider rejection, sender verification and timeout errors happen after the browser response. Verify the sender domain and provider configuration using [Email Delivery](../self-hosting/email-delivery.md).

### Local `npm run dev` does not send emails to my inbox

- **Cause**: Expected behavior. Both `npm run dev` and `npm run dev:test` force `EMAIL_PREVIEW=true` on `127.0.0.1` so local runs never send external mail.
- **Fix**: Read captured verification/reset links at `http://127.0.0.1:8766/api/auth/email-preview` (or port `8767` for `dev:test`).

### `Sign in again before changing linked accounts.` or `Sign in again before deleting your account.` (`401`)

- **Cause**: Sensitive account operations (OAuth approval, `POST /api/account/email`, `POST /api/account/email/change`, `DELETE /api/account/email`, `POST /api/account/telegram`, `DELETE /api/account/telegram`, POST and DELETE on `/api/account/whatsapp` and `/api/account/discord`, `POST /api/account/shortcut`, `DELETE /api/account`, and completing `attach` or `change_email` links) require a session approved within the last **15 minutes** (`RECENT_AUTH_MS = 900000`).
- **Fix**: Complete the in-place authentication prompt to resume the account action.

### Messenger account already has a calendar (`409`)

The chat may already belong to a separate account. Start linking from **Connections → Messengers** and complete the messenger handoff. If prompted, send `/merge` in the private chat to check which empty account you can remove and which calendar you keep. Review the browser details before confirming. Other sign-ins, settings or access grants can prevent a merge. See [account linking and removal](../architecture/auth-and-accounts.md).

If both calendars have entries, they stay separate. To keep only one, download the data you need, delete the unwanted account in Settings, then reconnect. If the browser returns a conflict, sign in with the linked messenger to check the account first.

## Telegram bot issues

### `This bot has an active webhook. Local polling cannot run alongside it.`

- **Cause**: `npm run bot:dev` detected a webhook configured on the bot token in `.env`.
- **Fix**: Use a dedicated BotFather development bot for local polling; never point `bot:dev` at a production bot token.

### Typed messages work but voice notes fail

If Telegram, WhatsApp or Discord says voice transcription is unavailable, look for `Speech service refused transcription (HTTP 403).` in Workers Logs. The same message can report HTTP 401, 402 or 404. Check [Voice access on the affected environment’s xAI key](../deployment/environments.md#voice-recognition), then check billing and model access. Preview and production use separate keys.

If the bot asks you to repeat the recording instead, try a clear voice note under three minutes and 6 MiB. Check the spoken language in **Connections → Messengers**. The bot asks again when neither transcript makes sense or a completed comparison produces no valid choice. If the comparison request fails instead, the bot retries delivery. Check Chat access and the configured router model if those retries fail.

### Bot stops replying or replies with rate-limit / failure messages

- **Cause**: Per-sender D1 rate limits (`12/60s` for scoring, `30/60s` for control), xAI API failure/timeout (`60s`), turn processing window exceeded (`90s`), execution budget exceeded (`8` steps / `16` tool calls / `150,000` state bytes), or the 120-second delivery deadline elapsed.
- **Fix**: Check Cloudflare Worker logs (`npx wrangler tail your-worker-name`). Inspect `messenger_deliveries` for updates marked `failed` after 3 attempts. Scoring guides must fit within 60,000 UTF-8 bytes across all channels.

### The webhook acknowledges messages but there is no reply

Check the scoring producer and consumer bindings, oldest queued message age, the matching dead-letter queue and Workers Logs. Compare the update ID in `scoring_work` with its `messenger_deliveries` status. An unclaimed reference may be waiting behind an earlier update for the same account. A completed row has no payload. Verify the active preview generation and owner restriction when testing preview. For email use the separate mail queue and `mail_jobs`. Keep recipient addresses, payloads, codes and tokens out of diagnostics.

### A linked messenger cannot be disconnected

In **Connections → Messengers**, disconnecting requires a recent session and approval in the messenger being removed. Keep a verified email or another linked and available messenger for sign-in. If the messenger you want to disconnect is disabled, restore its configuration and webhook for the same app and sender before trying again. Only that messenger can approve its removal. Disconnect a phone-based account before giving up its number.

In a private chat, `/unlink` requires confirmation and leaves the calendar available through another sign-in method. If this is the only sign-in and the calendar has entries, add a verified email or connect another messenger first. For an eligible empty calendar, the bot can offer permanent account deletion after an additional confirmation.

## Apple Shortcuts & Siri issues

### The shortcut never asked for a token

On the site hosting your account, go to **Connections → Apple Shortcuts & Siri**, create a token, confirm your identity if prompted and copy the token while it is visible. Open **Add to Apple Shortcuts**. If the iCloud page appears, select **Get Shortcut**. Choose **Set Up Shortcut** and paste just the token into the setup field. Select **Add Shortcut**. Keep the configured shortcut private.

The [import question](https://support.apple.com/guide/shortcuts/add-import-questions-to-shared-shortcuts-apdf330fd3a0/10.0/ios/27) appears during setup. If you skipped it or installed an older copy, open the shortcut editor and put the token in the first **Text** action. Regenerating a token invalidates the old one immediately. Update every copy that uses it.

To change the Siri phrase, tap the three dots on the shortcut, tap the down arrow beside its name and choose **Rename**. Enter **Log a win** and tap **Done**, then say “Hey Siri, Log a win”. At **Tell Daymerit**, describe your activity. Never dictate a token. If asked, check that the destination matches your own installation before allowing access.

If **Add to Apple Shortcuts** is missing, use the manual instructions on your own site. One-click setup requires an iCloud template configured for that target.

### `POST /shortcuts/message` returns `401`, `429`, or `503`

- **`401` (`WWW-Authenticate: Bearer realm="daymerit-shortcuts"`)**: The token was rotated or revoked (including mid-turn), a password reset cleared `shortcut_tokens`, the `Authorization` header does not match `Bearer dm_sc_<43-chars>`, or the account has an unverified `account_emails` row. Regenerate the token in **Connections → Apple Shortcuts & Siri** (and verify any attached email) then replace the first **Text** value in the template or update the authorization header in a manually created shortcut.
- **`429`**: Another Shortcut turn is still holding the 95-second single-turn concurrency lease (`Retry-After: 5`), or the IP/per-user rate limit (`12/60s`, `60/3600s`, `240/86400s`) was exceeded. Wait for `Retry-After` and retry.
- **`503` (`Assistant is not configured.`)**: `XAI_API_KEY` is not set on the Worker (expected in `npm run dev:test`). Configure `XAI_API_KEY` in `.env` (local Wrangler) or the release environment (production).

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

Review the [repository variables](../deployment/environments.md#repository-variables), including the support mailbox and any optional shortcut link. To use a custom documentation site, follow [GitHub Pages setup](../deployment/github-pages.md).
