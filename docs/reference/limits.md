---
title: Limits and Budgets
description: Authoritative rate limits, payload caps, validation boundaries, lifetimes, and Telegram/AI execution budgets in Daymerit.
---

All limits below are verified against [src/server/http/middlewares/rate-limit.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/middlewares/rate-limit.ts), [src/shared/schemas.ts](https://github.com/werreour/daymerit/blob/main/src/shared/schemas.ts), `src/shared/targets.ts`, [src/server/use-cases/bot/scoring-agent.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/scoring-agent.ts), and [src/server/use-cases/bot/state-budget.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/state-budget.ts).

## Rate Limits

Daymerit combines Cloudflare's native edge rate-limit bindings (`RL_BURST_20M`, `RL_BURST_60M`, `RL_BURST_120M` over 60-second windows) with atomic D1 fixed-window counters (`request_limits`). Client IP keys are derived **exclusively** from `CF-Connecting-IP` (IPv4 exact, IPv6 normalized to `/64`, invalid/missing collapsed into a single `missing-ip` bucket; `X-Forwarded-For` is never read). Exceeded limits return `429` with `Retry-After`.

### Route-Level Policies

| Policy             | Scope    | Native Burst (per 60s)  | D1 Sustained Limit        | Applied Routes                                                                                                                                                                                     |
| ------------------ | -------- | ----------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browserPreAuth`   | IP       | `120` (`RL_BURST_120M`) | —                         | `POST /api/auth/logout`, all authenticated `/api/*`                                                                                                                                                |
| `browserWrite`     | User     | `120` (`RL_BURST_120M`) | `120 / 60s`               | `PATCH /api/profile`, `DELETE /api/oauth/connections/:id`, `DELETE /api/account/email`, `DELETE /api/account/telegram`, `DELETE /api/account`, `PUT /api/rubric`, `POST/PATCH/DELETE /api/events*` |
| `mcpPreAuth`       | IP       | `120` (`RL_BURST_120M`) | —                         | `/mcp` (before token lookup)                                                                                                                                                                       |
| `mcpUser`          | MCP User | `120` (`RL_BURST_120M`) | `120 / 60s`               | `POST /mcp` (after token lookup)                                                                                                                                                                   |
| `oauthRegister`    | IP       | `20` (`RL_BURST_20M`)   | `20 / 3600s`              | `POST /oauth/register`                                                                                                                                                                             |
| `oauthAuthorize`   | IP       | `60` (`RL_BURST_60M`)   | —                         | `GET /oauth/authorize`                                                                                                                                                                             |
| `oauthToken`       | IP       | `60` (`RL_BURST_60M`)   | `60 / 60s`                | `POST /oauth/token`, `POST /oauth/revoke`                                                                                                                                                          |
| `oauthConsent`     | User     | `20` (`RL_BURST_20M`)   | `20 / 60s`                | `POST /api/oauth/consent`                                                                                                                                                                          |
| `emailToken`       | IP       | `60` (`RL_BURST_60M`)   | `60 / 60s`                | `POST /api/auth/email/inspect`, `POST /api/auth/email/complete`                                                                                                                                    |
| `passwordInit`     | IP       | `60` (`RL_BURST_60M`)   | `60 / 900s`               | `POST /api/auth/password-init`                                                                                                                                                                     |
| `authLoginBurst`   | IP       | `60` (`RL_BURST_60M`)   | Plus handler limits below | `POST /api/auth/login`                                                                                                                                                                             |
| `mailSendBurst`    | IP       | `20` (`RL_BURST_20M`)   | Plus handler limits below | `POST /api/auth/register`, `/resend`, `/forgot-password`                                                                                                                                           |
| `emailAttachBurst` | IP       | `20` (`RL_BURST_20M`)   | Plus handler limits below | `POST /api/account/email`, `POST /api/account/email/change`                                                                                                                                        |
| `telegramLogin`    | IP       | `20` (`RL_BURST_20M`)   | `20 / 900s`               | `POST /api/auth/request`                                                                                                                                                                           |
| `authStatusPoll`   | IP       | `120` (`RL_BURST_120M`) | —                         | `GET /api/auth/status`                                                                                                                                                                             |
| `telegramLink`     | User     | `20` (`RL_BURST_20M`)   | `5 / 600s`                | `POST /api/account/telegram`                                                                                                                                                                       |

### Additional D1 Handler Limits

- **Email login & challenge completion (`enforceAuthLoginLimits`)**: `40 / 900s` (15 min) per IP **and** `10 / 900s` per email address.
- **Account email sends (`enforceMailSendLimits`)**: `20 / 3600s` (1 hr) per IP, `1 / 60s` per email, **and** `5 / 3600s` per email.
- **Email attachment & change (`enforceEmailAttachLimits`)**: All `enforceMailSendLimits` buckets **plus** `5 / 3600s` per user.
- **Telegram webhook (`BOT_POLICIES`)**: `12 / 60s` per sender for scoring messages; `30 / 60s` per sender for `/start` and auth callbacks.

## Payload, Schema, and Pagination Limits

| Area                                                | Limit                                                                                                                    | Source                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Default JSON request body                           | `150,000` bytes                                                                                                          | `readBody()` in `src/server/http/responses.ts`, `/mcp`       |
| OAuth form body (`/oauth/token`, `/oauth/revoke`)   | `20,000` bytes                                                                                                           | `readFormInput()` in `src/server/http/oauth.ts`              |
| Telegram webhook body                               | `20,000` bytes                                                                                                           | `WEBHOOK_MAX_BYTES` in `src/server/http/telegram/webhook.ts` |
| Event `id`                                          | `1..100` chars (`/^[a-zA-Z0-9:_-]{1,100}$/`)                                                                             | `src/server/core/calendar-input.ts`                          |
| Event `title`                                       | `1..300` chars (trimmed)                                                                                                 | `src/shared/schemas.ts`                                      |
| Event `points`                                      | Integer `-999..999`                                                                                                      | `src/shared/schemas.ts` & DB `CHECK`                         |
| Event `context` / `description`                     | `50,000` chars each                                                                                                      | `src/shared/schemas.ts`                                      |
| Scoring guide `notes`                               | `20,000` chars                                                                                                           | `src/shared/schemas.ts`                                      |
| Scoring guide `rules`                               | Up to `200` rules; `id` `1..80` chars; `title`/`unit`/`criteria` `1..2000` chars; total document `<= 60,000` UTF-8 bytes | `src/shared/schemas.ts`                                      |
| Point target (`target`)                             | `period`: `day` \| `week` \| `month`; `points`: `0.01..100000` (step `0.01`); default `20 / day` when unset              | `src/shared/targets.ts`, `user_targets` `CHECK`              |
| Events page size (`GET /api/events`, `list_events`) | Default `50`, max `100`                                                                                                  | `src/shared/calendar-api.ts`                                 |
| OAuth connections page size                         | Default `100`, max `100`                                                                                                 | `src/shared/connections-api.ts`                              |
| Encoded keyset cursor                               | Max `256` chars                                                                                                          | `src/shared/cursor.ts`                                       |
| Password length & strength                          | Max `256` chars; zxcvbn score `>= 2`; client PBKDF2 `600,000` iterations                                                 | `password-strength.ts`, `password-kdf.ts`                    |
| Browser ZIP export                                  | Max `25,000,000` characters, `20,000` pages, `3` retry attempts on `429`                                                 | `src/client/settings/data-export.ts`                         |
| Local email preview table                           | Retains newest `20` rows                                                                                                 | `src/server/models/email-preview.ts`                         |

## Lifetimes and Retention Windows

| Artifact                                                     | Duration                        | Source                                   |
| ------------------------------------------------------------ | ------------------------------- | ---------------------------------------- |
| Approved browser session (`ritm_browser`)                    | `30 days` (`2,592,000s`)        | `SESSION_SECONDS`                        |
| Pending Telegram login / link challenge                      | `10 minutes` (`600s`)           | `PENDING_SECONDS`                        |
| Recent-session window (linking/email/deletion)               | `15 minutes` (`900s`)           | `RECENT_AUTH_SECONDS`                    |
| Email `register` / `verify` / `attach` / `change_email` link | `24 hours` (`86,400s`)          | `VERIFY_CHALLENGE_SECONDS`               |
| Email `reset` link                                           | `30 minutes` (`1,800s`)         | `RESET_CHALLENGE_SECONDS`                |
| OAuth authorization code                                     | `5 minutes` (`300s`)            | `AUTH_CODE_SECONDS`                      |
| OAuth access token (`rat_*`)                                 | `1 hour` (`3,600s`)             | `ACCESS_TOKEN_SECONDS`                   |
| OAuth refresh token (`rrt_*`)                                | `30 days` (`2,592,000s`)        | `REFRESH_TOKEN_SECONDS`                  |
| Telegram delivery lease                                      | `180 seconds`, max `3` attempts | `LEASE_SECONDS`, `MAX_DELIVERY_ATTEMPTS` |
| Settled Telegram delivery receipt retention                  | `30 days` (`2,592,000s`)        | `RECEIPT_RETENTION_SECONDS`              |

## Telegram Bot and xAI Execution Budgets

| Budget                                       | Value                                                                                                                                                                                                 | Source                                               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Overall turn processing window               | `90,000 ms` (90s)                                                                                                                                                                                     | `TURN_WINDOW_MS`                                     |
| xAI HTTP request timeout                     | `60,000 ms` (60s)                                                                                                                                                                                     | `XAI_TIMEOUT_MS`                                     |
| Telegram API request timeout                 | `35s` (webhook), `40s` (local poller)                                                                                                                                                                 | `runtime.ts`, `scripts/dev/telegram.ts`              |
| Max model steps per turn                     | `8`                                                                                                                                                                                                   | `MAX_MODEL_STEPS`                                    |
| Max pending tool calls in one model response | `8`                                                                                                                                                                                                   | `MAX_PENDING_TOOL_CALLS`                             |
| Max total tool calls per turn                | `16`                                                                                                                                                                                                  | `MAX_TOTAL_TOOL_CALLS`                               |
| Max output tokens                            | Router `300`, Scorer `2,000`, Summarizer `1,200`                                                                                                                                                      | `src/server/use-cases/bot/xai.ts`                    |
| Incoming user message truncation             | `4,000` chars (Telegram schema `4,096`)                                                                                                                                                               | `MAX_MESSAGE_LENGTH`                                 |
| Outgoing Telegram message chunk size         | `3,800` chars                                                                                                                                                                                         | `TELEGRAM_CHUNK_SIZE`                                |
| Max xAI HTTP JSON response                   | `256,000` bytes                                                                                                                                                                                       | `MAX_AI_RESPONSE_BYTES`                              |
| Max single model `output` array              | `60,000` bytes                                                                                                                                                                                        | `MAX_MODEL_OUTPUT_BYTES`                             |
| Max `read_rubric` tool output                | `64,000` UTF-8 bytes                                                                                                                                                                                  | `MAX_RUBRIC_TOOL_OUTPUT_BYTES`                       |
| Max `find_events` tool output                | `48,000` UTF-8 bytes; default `20` matches (up to `200` when `from` and `to` span `<= 36` inclusive days, else capped at `20`); `200` scanned candidates per text query; default `90`-day text window | `state-budget.ts`, `models/bot.ts`                   |
| Turn state compaction target / hard cap      | Compact above `64,000` bytes (older `find_events` pages `> 25` events roll up per day); hard cap `150,000` bytes                                                                                      | `COMPACT_STATE_TARGET_BYTES`, `MAX_TURN_STATE_BYTES` |
| Summarizer input / output cap                | Input `24,000` bytes; stored `bot_threads.summary` `3,500` chars                                                                                                                                      | `MAX_SUMMARIZE_INPUT_BYTES`, `SUMMARY_MAX_LENGTH`    |
