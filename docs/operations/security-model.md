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

## Credential and Token Security

- **Passwords**: The browser derives a 256-bit `PBKDF2-HMAC-SHA256` (`600,000` iterations) proof (`clientHash`) using a per-account 16-byte salt (or deterministic decoy salt for unknown emails). The server wraps `clientHash` with `HMAC-SHA256(PASSWORD_PEPPER, "wrap:" + clientHash)` and compares digests in constant time (`sameSecret`). Raw passwords are not transmitted, though the server still verifies proofs and can be targeted offline if both D1 and `PASSWORD_PEPPER` leak.
- **Hashed bearer secrets**: Browser session cookies (`ritm_browser`), email challenge tokens, Telegram login/link challenges, OAuth authorization codes, OAuth access tokens (`rat_*`), and OAuth refresh tokens (`rrt_*`) are all stored in D1 **only as SHA-256 hashes**.
- **Fragment-only email tokens**: Verification and recovery links use `/#email=<token>` so tokens stay out of HTTP paths, query strings, and `Referer` headers.
- **OAuth replay defense**: Authorization codes and refresh tokens are single-use and consumed atomically in D1 batches. Replaying a used refresh token immediately revokes the entire `oauth_grants` row.
- **Recovery invalidation**: Completing a password reset atomically deletes all browser sessions, revokes all active OAuth grants, burns unused OAuth codes, and invalidates other pending email challenges for that user.
- **Recent-session step-up**: Linking or unlinking Telegram and attaching an email require a session approved within the last 15 minutes (`RECENT_AUTH_SECONDS = 900`). Unlinking Telegram also requires a verified email on the account.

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
