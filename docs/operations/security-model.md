---
title: Security Model
description: Trust boundaries, tenant isolation, credential handling, browser protections, and honest operational limits in Daymerit.
---

Daymerit is designed around strict tenant isolation, explicit protocol boundaries, and defense in depth across Cloudflare Workers, D1, and the browser—while being transparent about what the server and third-party providers can see.

## What Daymerit Is (and Is Not)

- **Not end-to-end encrypted**: Activity titles, dates, points, contexts, descriptions, scoring guides, point targets, and Telegram bot conversations are stored in plaintext in Cloudflare D1 so the server, browser views, MCP tools, and Telegram scoring assistant can process them.
- **Operator and provider visibility**: Authorized operators with Cloudflare/D1 access can technically inspect stored rows. External providers receive only the data required for their role:
  - **Cloudflare** hosts the Worker, static assets, rate limits, and D1 database.
  - **Resend** (or optional Cloudflare Email Service) receives recipient email addresses and verification/recovery message content.
  - **Telegram** processes bot chats, inline approval callbacks, and Telegram user identifiers.
  - **xAI** receives bot chat turns, thread summaries, and relevant scoring guide/activity data when using the Telegram bot (`store: false` is set on every API call, though provider-side operational retention is outside Daymerit's control). xAI is **never** called for browser calendar views or MCP requests.
  - **User-authorized MCP assistants** receive data within their granted OAuth scope (`calendar:read` / `calendar:write`) until revoked.

## Trust Boundaries at a Glance

| Surface                           | Authentication & Scoping                                                                    | Primary Defenses                                                                                          | Honest Limitation                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Browser API (`/api/*`)            | `ritm_browser` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api`) + `verifiedEmailSession` | Mandatory same-origin `Origin` on writes, `If-Daymerit-Account` precondition, native + D1 rate limits     | Not E2E encrypted; server processes plaintext calendar data                         |
| OAuth & MCP (`/oauth/*`, `/mcp`)  | PKCE `S256` code flow, `rat_*` bearer token bound to `<origin>/mcp` and `user_id`           | Single-use codes, refresh-token replay revokes whole grant, per-tool scope gate, no server-side xAI calls | Authorized assistant providers control copies they retrieve                         |
| Telegram Webhook (`/webhook`)     | Constant-time `X-Telegram-Bot-Api-Secret-Token` check + private non-bot chat filter         | Durable D1 leases (`180s`), atomic rate-limit admission, idempotent `bot_operations` receipts             | Telegram and xAI process chat content needed for bot turns                          |
| Static Shell & SW (`/`, `/sw.js`) | Public unauthenticated build artifacts only                                                 | Strict CSP, `X-Frame-Options: DENY`, `Cache-Control: no-store`, private URLs bypass Cache Storage         | Compromised browser extension or XSS in trusted origin could read active session UI |

## Principal Binding and Tenant Isolation

- **Server-resolved identity**: Every authenticated path binds the account ID once in trusted server middleware (`accountSession` for browser cookies, `mcpOAuth` for OAuth access tokens, `telegramAccount` for Telegram private chats) before constructing `new Calendar(env, userId)`, `new BotStore(env, userId)`, or `new TargetStore(env, userId)` (`src/server/models/targets.ts`).
- **No model-selected account IDs**: Neither MCP tools nor Telegram bot tools accept a user or account parameter. All SQL queries filter explicitly by `user_id`.
- **Composite event primary key**: Since migration `0018`, `events` uses `PRIMARY KEY (user_id, id)`. An event ID created by one account cannot collide with or overwrite an event ID belonging to another account.
- **Precondition header**: Browser requests attach `If-Daymerit-Account` to prevent multi-request operations (such as paginated ZIP exports or tab switches) from mixing two accounts if cookies change mid-flight.

## Prompt-Injection Isolation and Bot Abuse Controls

- **Cross-tenant isolation against prompt injection**: Because `user_id` is bound in trusted server code (`accountSession`, `mcpOAuth`, and Telegram webhook `sender.id`) before any model or tool executes, neither Telegram bot tools nor MCP tools accept an account or user ID parameter, and every query, mutation, cursor, revision, receipt, and export is scoped to `(user_id, id)`. Even under prompt injection via user messages, scoring guides, or stored activity text, an assistant has no code path to read or modify another user's data.
- **Bot general-purpose abuse and prompt-injection defense**: The Telegram webhook ([src/server/use-cases/bot/xai.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/xai.ts), [src/server/use-cases/bot/scoring-agent.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/scoring-agent.ts)) runs a two-model xAI pipeline in which a lightweight scope router (`XAI_ROUTER_MODEL`) admits Daymerit record management, settings, and brief record-grounded reflections/pattern summaries about logged activities, points, and targets while rejecting off-topic requests (general coding, essays, homework, training or study plans/programs, long-form writing, general advice, roleplay—even if referencing logged activities) before invoking the main scoring model. System prompts frame user text, scoring guides, activity records, and conversation history strictly as untrusted data; the scoring model can invoke only eight narrowly scoped ledger tools ([src/server/use-cases/bot/tool-definitions.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/tool-definitions.ts))—including bounded indexed `find_events` queries capped at `20` matches (or up to `200` only when both `from` and `to` span at most `36` inclusive days)—with no web browsing, code execution, or arbitrary HTTP fetch. Admission is further bounded by private non-bot chat filtering, per-sender atomic D1 rate limits (`12/60s` scoring, `30/60s` control), and strict input/output, step (`8`), tool-call (`16`), turn-state byte (`150,000`), and wall-clock (`90s`) execution budgets.

## Credential and Token Security

- **Passwords**: The browser derives a 256-bit `PBKDF2-HMAC-SHA256` (`600,000` iterations) proof (`clientHash`) using a per-account 16-byte salt (or deterministic decoy salt for unknown emails). The server wraps `clientHash` with `HMAC-SHA256(PASSWORD_PEPPER, "wrap:" + clientHash)` and compares digests in constant time (`sameSecret`). Raw passwords are not transmitted, though the server still verifies proofs and can be targeted offline if both D1 and `PASSWORD_PEPPER` leak.
- **Hashed bearer secrets**: Browser session cookies (`ritm_browser`), email challenge tokens, Telegram login/link challenges, OAuth authorization codes, OAuth access tokens (`rat_*`), and OAuth refresh tokens (`rrt_*`) are all stored in D1 **only as SHA-256 hashes**.
- **Fragment-only email tokens**: Verification and recovery links use `/#email=<token>` so tokens stay out of HTTP paths, query strings, and `Referer` headers.
- **OAuth replay defense**: Authorization codes and refresh tokens are single-use and consumed atomically in D1 batches. Replaying a used refresh token immediately revokes the entire `oauth_grants` row.
- **Recovery invalidation**: Completing a password reset atomically deletes all browser sessions, revokes all active OAuth grants, burns unused OAuth codes, and invalidates other pending email challenges for that user.
- **Recent-session step-up and atomic account lifecycle guards**: Attaching an email, requesting or completing an email change (`POST /api/account/email/change` + `change_email` completion), removing an email (`DELETE /api/account/email`), linking or unlinking Telegram, and deleting an account (`DELETE /api/account`) all require a session approved within the last 15 minutes (`RECENT_AUTH_SECONDS = 900`). Email changes return anti-enumeration `202` responses without sending mail when the target address is already taken, enforce the recent-session check before verifying the current password proof (`pbkdf2-hmac-v1`) on completion, and swap `account_emails.email` atomically while rotating the session cookie. `DELETE /api/account/email` and `DELETE /api/account/telegram` enforce symmetric atomic SQL guards (`EXISTS` checks on the remaining sign-in method) so concurrent removal cannot lock out an account. `DELETE /api/account` additionally requires a localized confirmation phrase ([src/shared/account-api.ts](https://github.com/werreour/daymerit/blob/main/src/shared/account-api.ts)), purges all 18 tenant-scoped tables (including `bot_operations` via `json_extract(arguments, '$.userId')`) in a single `env.DB.batch` (with `events` before rollup/revision tables), clears `ritm_browser`, and causes concurrent writes and old cookies/OAuth/MCP tokens to fail closed immediately.

## Network, Origin, and Browser Controls

- **Same-origin enforcement**: [src/server/http/middlewares/same-origin.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/middlewares/same-origin.ts) rejects any cross-origin `Origin` header on `/api/*`, `/oauth/*`, and `/mcp`, and **requires** an exact same-origin `Origin` header on all non-`GET`/`HEAD` requests to `/api/*`.
- **Session cookie hardening**: `ritm_browser` is `HttpOnly; SameSite=Strict; Path=/api` (plus `Secure` on HTTPS).
- **Custom domain only**: `scripts/release/worker-config.ts` enforces `workers_dev: false` and `preview_urls: false` so the Worker is reachable only on your configured custom domain.
- **Response headers**:
  - Static assets ([public/_headers](https://github.com/werreour/daymerit/blob/main/public/_headers)) send `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and a strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`).
  - Wrapped JSON and protocol responses ([src/server/http/responses.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/responses.ts)) always set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- **Safe Markdown**: User-authored Markdown rendered in the UI passes through `marked` + `DOMPurify` with a strict tag/attribute allowlist and URL scheme filtering (`https:`, `mailto:`, or same-origin only).
- **Public-only service worker**: API, OAuth, MCP, webhook, and tokenized auth URLs never enter Cache Storage; `/sw-update.html` validates return destinations through `localDestination()` to block open redirects.
- **IP attribution**: Rate limiting reads `CF-Connecting-IP` exclusively and ignores spoofable `X-Forwarded-For` headers.

## Publication and Secret Hygiene

`npm run scan:publication` ([scripts/checks/publication.ts](https://github.com/werreour/daymerit/blob/main/scripts/checks/publication.ts)) inspects tracked files, untracked non-ignored files, built browser assets in `dist/` and `docs-site/dist/`, and the full Git commit history (blobs up to 2 MB) for forbidden local paths (`.env*`, `.dev.vars*`, `.private-backups/`, `output/`, lock/token files), known provider key patterns, and values present in local env files—without printing matched secret values. Pattern scanning complements, and does not replace, manual review before publishing changes.

The `/webhook` endpoint returns plain-text responses directly; it does not use the JSON response wrapper or its security/cache headers.
