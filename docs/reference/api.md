---
title: HTTP API Reference
description: Complete endpoint map, authentication rules, query parameters, and response shapes for Daymerit's Worker HTTP API.
---

All Worker routes are registered in [src/server/routes.ts](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts). The JSON and MCP response wrappers set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.

## Common Conventions

- **JSON requests**: Write endpoints require `Content-Type: application/json` (`415` otherwise) and a UTF-8 JSON object body up to `150,000` bytes (`413` otherwise).
- **Origin enforcement**: All `/api/*` routes run `apiOrigin`: cross-origin `Origin` headers are rejected with `403`, and non-`GET`/`HEAD` requests **require** an exact same-origin `Origin` header. `/oauth/*` and `/mcp` reject mismatched `Origin` headers when present.
- **Browser session cookie**: Authenticated `/api/*` endpoints require an approved `ritm_browser` cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api`). Email-authenticated sessions must also have a verified email (`verifiedEmailSession`, `403` otherwise) for every endpoint except `GET /api/profile`.
- **Account precondition header**: Authenticated `/api/*` endpoints accept `If-Daymerit-Account: <user_id>`. If it does not match the cookie's resolved user, the server returns `409`.
- **Error format**: API errors return `{ "error": "<message>" }`. OAuth/well-known errors return `{ "error": "<oauth_code>", "error_description": "<message>" }`.

## Public Auth Endpoints (`/api/auth/*`)

| Method & Path                    | Purpose & Request Body / Query                                                                                     | Response                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/auth/options`          | Check enabled sign-in methods.                                                                                     | `200 { "email": true, "telegram": boolean, "whatsapp": false }`                                                                                                                       |
| `POST /api/auth/register`        | Start email registration (or resend verification for unverified email). Body: `{ "email", "language"? }`.          | `202 { "status": "check_email" }`                                                                                                                                                     |
| `POST /api/auth/resend`          | Same handler as `/api/auth/register`.                                                                              | `202 { "status": "check_email" }`                                                                                                                                                     |
| `POST /api/auth/forgot-password` | Request password reset link (30-min TTL). Body: `{ "email", "language"? }`.                                        | `202 { "status": "check_email" }`                                                                                                                                                     |
| `POST /api/auth/password-init`   | Look up PBKDF2 salt (or HMAC decoy salt). Body: `{ "email" }`.                                                     | `200 { "salt": "<32-hex>" }`                                                                                                                                                          |
| `POST /api/auth/login`           | Sign in with client PBKDF2 proof. Body: `{ "email", "clientHash": "<64-hex>" }`.                                   | `200 { "status": "approved", "user": Profile }` + `Set-Cookie`; `403 { "status": "verification_required" }` if unverified; `401` on mismatch.                                         |
| `POST /api/auth/email/inspect`   | Inspect `#email=<token>` challenge. Body: `{ "token": "<43-char>" }`.                                              | `200 { "purpose", "language", "salt", "settingPassword", "email"? }` (`email` present for `change_email`), `409` if claimed, or `410`.                                                |
| `POST /api/auth/email/complete`  | Complete `register`, `verify`, `attach`, `reset`, or `change_email`. Body: `{ "token", "clientHash" }`.            | `200 { "status": "approved", "user": Profile }` + `Set-Cookie`. `401`/`409`/`410` on guard, password proof, or replay failure.                                                        |
| `POST /api/auth/request`         | Start Telegram browser login challenge (10-min TTL). Body: `{ "language"?, "timezone"?, "screen"?, "platform"? }`. | `201 { "status": "pending", "expiresAt", "botUrl" }` + `Set-Cookie` (or `200` for a reused pending session; an approved session returns `{ "status": "approved", "user": Profile }`). |
| `GET /api/auth/status`           | Poll current cookie's Telegram login status.                                                                       | `200 { "status": "pending" \| "approved" \| "denied" \| "expired", "expiresAt", "user": Profile \| null }`                                                                            |
| `POST /api/auth/logout`          | Delete current session row and clear cookie (`Max-Age=0`).                                                         | `200 { "ok": true }`                                                                                                                                                                  |
| `GET /api/auth/email-preview`    | Localhost + `EMAIL_PREVIEW=true` only (`404` otherwise).                                                           | `200 { "messages": [{ "recipient", "subject", "text" }] }`                                                                                                                            |

## Account, Profile, and Linking Endpoints

| Method & Path                      | Auth Gate                                 | Request & Response                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/profile`                 | `accountSession`                          | Returns `Profile`: `{ id, language, target: { period: "day" \| "week" \| "month", points, usesDefaultTarget }, time_zone, created_at, email, emailVerified, telegram: { id } \| null, whatsapp: { implemented: false, linked: false } }`. Absent `user_targets` rows default to `{ period: "day", points: 20, usesDefaultTarget: true }`.                                                                                                                             |
| `PATCH /api/profile`               | `accountSession` + `verifiedEmailSession` | Strict body `{ "language"?: LanguageCode, "timeZone"?: IANA, "target"?: { "period": "day" \| "week" \| "month", "points": number } }` (at least one required; `points` `0.01..100000` in `0.01` steps; saving any explicit target sets `usesDefaultTarget: false`). Returns updated `Profile` (`409` if the account changed or is unavailable).                                                                                                                       |
| `POST /api/account/email`          | Verified + recent session (15m)           | Body `{ "email", "language"? }`. Sends `attach` link if email unused and account has no email (`409` if account already has an email). Returns `202 { "status": "check_email" }`.                                                                                                                                                                                                                                                                                     |
| `POST /api/account/email/change`   | Verified + recent session (15m)           | Strict body `{ "email", "language"? }` (`emailAttachBurst` + `enforceEmailAttachLimits`). Requires verified email (`409` otherwise) and a different valid address (`400`). Returns `202 { "status": "check_email" }` without sending mail if the target email belongs to another account (anti-enumeration); otherwise sends a 10-locale `change_email` verification link completed via `/api/auth/email/inspect` and `/api/auth/email/complete` with password proof. |
| `DELETE /api/account/email`        | Verified + recent session (15m)           | No body (`browserWrite`). Atomically guarded in SQL on a linked Telegram account (`409` otherwise); removes any attached email (verified or unverified). Deletes `account_emails`, purges `email_challenges`, revokes other `'email'` sessions, transitions the caller's active `'email'` session to `'telegram'`, and returns updated `Profile`.                                                                                                                     |
| `POST /api/account/telegram`       | Verified + recent session (15m)           | Starts Telegram link challenge. Returns `200 { "challenge", "botUrl", "expiresAt" }`.                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET /api/account/telegram/status` | Verified                                  | Query `?challenge=<43-char>`. Returns `200 { "status": "pending" \| "approved" \| "denied" \| "expired" }`.                                                                                                                                                                                                                                                                                                                                                           |
| `DELETE /api/account/telegram`     | Verified + recent session (15m)           | Atomically guarded in SQL on a verified email (`400` on pre-check; `409` if raced with email removal). Removes Telegram link and Telegram browser sessions; returns updated `Profile`.                                                                                                                                                                                                                                                                                |
| `DELETE /api/account`              | Verified + recent session (15m)           | Strict body `{ "confirmation": string }` matching `'delete my account'` or any of the 10 localized phrases in `src/shared/account-api.ts` (`400` otherwise). Atomically purges all 18 tenant-scoped tables (including `bot_operations` via `json_extract(arguments, '$.userId')`) in a single `DB.batch`, clears `ritm_browser` (`Max-Age=0`), and returns `200 { "ok": true }`.                                                                                      |

## Calendar and Scoring Guide Endpoints

All calendar and rubric routes require `accountSession` + `verifiedEmailSession`.

### `GET /api/calendar?month=YYYY-MM`

Returns materialized daily totals for the calendar grid spanning the Monday–Sunday weeks covering `month`, plus all months with recorded events and the current revision `snapshot`. Supports `If-None-Match` (`304 Not Modified`) with `ETag: "calendar-<userId>-<month>-<revision>"`.

```json
{
  "month": "2026-12",
  "days": [{ "date": "2026-12-05", "points": 2, "count": 1 }],
  "months": ["2026-12"],
  "snapshot": 4
}
```

### `GET /api/events`

Lists events ordered by `(date DESC, time DESC, id DESC)` using keyset pagination (`offset` returns `400`).

- Query parameters:
  - `from` / `to`: Optional inclusive `YYYY-MM-DD` dates (`from <= to`).
  - `limit`: Integer `1..100` (default `50`).
  - `cursor`: Opaque base64url cursor (`<= 256` chars) encoding `{ d, t, i }`. Requires `snapshot`.
  - `snapshot`: Positive integer matching current `user_revisions.version` (`409` if calendar changed).
- First-page requests (no `cursor`, no `snapshot`) emit and validate `ETag: "events-<userId>-<from>-<to>-<limit>-<revision>"`.
- Response: `{ "events": Activity[], "nextCursor": string | null, "snapshot": number }`.

### Activity CRUD

| Method & Path                        | Request                                                                                                                                             | Response                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `POST /api/events`                   | `{ id?, date, time, title, points, context?, description? }` (strict). Retrying same `id` with identical fields is idempotent (`409` if different). | `201 { "event": Activity }`                              |
| `GET /api/events/:id`                | `:id` matches `/^[a-zA-Z0-9:_-]{1,100}$/`.                                                                                                          | `200 { "event": Activity }` or `404`                     |
| `PATCH /api/events/:id`              | Partial event fields + required `version` (positive int).                                                                                           | `200 { "event": Activity }` or `409` on version mismatch |
| `DELETE /api/events/:id?version=<n>` | Required positive integer `version` query param.                                                                                                    | `200 { "ok": true }` or `409` on version mismatch        |

### Scoring Guide (`GET` and `PUT /api/rubric`)

- `GET /api/rubric`: Returns `{ "notes": string, "rules": Rule[], "version": number, "updatedAt": string }` with `ETag: "rubric-<userId>-<version>"` and `If-None-Match` (`304`) support.
- `PUT /api/rubric`: Strict body `{ "version": number, "document": { "notes": string, "rules": Rule[] } }` (max 60,000 UTF-8 bytes). Neither scoring guides nor events are restricted to English on the server; assistant and MCP instructions guide models to continue in the existing guide language or use the account's preferred language when starting fresh, unless explicitly instructed otherwise. Returns `200 { "notes", "rules", "version": version + 1 }` or `409`.

## OAuth, Connections, MCP, and Webhook Endpoints

| Method & Path                                                                                        | Auth                                                    | Behavior                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /.well-known/oauth-protected-resource` (`/*`)                                                   | Public                                                  | Protected resource metadata for `<origin>/mcp`.                                                                                        |
| `GET /.well-known/oauth-authorization-server` (`/*`), `GET /.well-known/openid-configuration` (`/*`) | Public                                                  | OAuth authorization server metadata.                                                                                                   |
| `POST /oauth/register`                                                                               | Public                                                  | Dynamic public client registration (`token_endpoint_auth_method: "none"`). Returns `201`.                                              |
| `GET /oauth/authorize`                                                                               | Public                                                  | Validates PKCE `S256` request and redirects `302` to `/?oauth=<json>`.                                                                 |
| `POST /oauth/token`                                                                                  | Public (`application/x-www-form-urlencoded`, max 20 KB) | `authorization_code` or `refresh_token` exchange; returns `rat_*` / `rrt_*` pair.                                                      |
| `POST /oauth/revoke`                                                                                 | Public (`application/x-www-form-urlencoded`, max 20 KB) | Revokes matching grant; always returns `200 {}`.                                                                                       |
| `GET /api/oauth/consent`                                                                             | Verified browser session                                | Validates OAuth params and returns `{ "name", "returnHost", "scope" }`.                                                                |
| `POST /api/oauth/consent`                                                                            | Verified browser session                                | Body includes OAuth params + `"decision": "approve" \| "deny"`. Returns `{ "redirect": string }`.                                      |
| `GET /api/oauth/connections`                                                                         | Verified browser session                                | Keyset-paginated active grants (`limit` `1..100`, default `100`; optional `cursor`; no `offset`).                                      |
| `DELETE /api/oauth/connections/:id`                                                                  | Verified browser session                                | Revokes owned OAuth grant. Returns `200 { "ok": true }`.                                                                               |
| `POST /mcp`                                                                                          | OAuth Bearer `rat_*`                                    | JSON-RPC 2.0 MCP endpoint (see [MCP Tools Reference](mcp-tools.md)). After authentication, non-`POST` returns `405`.                   |
| `POST /webhook`                                                                                      | `X-Telegram-Bot-Api-Secret-Token`                       | Telegram Bot API webhook (max 20 KB body). Bad secret returns `403` before method checking; an authenticated non-`POST` returns `405`. |

The `/webhook` endpoint returns plain-text responses directly; it does not use the JSON response wrapper or its security/cache headers.
