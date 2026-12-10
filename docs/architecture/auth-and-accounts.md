---
title: Auth and Accounts
description: Email and password proofs, Telegram sign-in and account linking, empty-account adoption, email change and removal, self-service account deletion, and browser session lifecycle.
---

Daymerit accounts live in the `users` table and can authenticate via verified email/password, linked Telegram, or both. WhatsApp authentication is not implemented (`whatsapp: { implemented: false, linked: false }`).

## Identity and Session Cookies

Browser sessions are stored in `browser_sessions` ([src/server/models/sessions.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/sessions.ts)) and carried in an HTTP-only cookie named `ritm_browser` ([src/server/http/middlewares/session.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/middlewares/session.ts)):

- Cookie format: 32 random bytes encoded as 43-character base64url; only its SHA-256 hash (`cookie_hash`) is stored in D1.
- Cookie attributes: `HttpOnly`, `SameSite=Strict`, `Path=/api`, `Max-Age=2592000` (30 days), and `Secure` on `https:` origins.
- Sensitive account actions—attaching an email, changing an email (request and `change_email` completion), removing an email, starting a Telegram link, disconnecting Telegram, completing an `attach` challenge, and deleting an account—require a **recent session** approved within the last 15 minutes (`RECENT_AUTH_SECONDS = 900` in [src/server/core/session.ts](https://github.com/werreour/daymerit/blob/main/src/server/core/session.ts)).
- Account-scoped browser requests also accept an optional `If-Daymerit-Account` precondition header (`ACCOUNT_PRECONDITION_HEADER`), checked in [src/server/http/middlewares/access-gate.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/middlewares/access-gate.ts). It never selects identity; if the active session belongs to a different account, the Worker returns `409` so multi-request flows (such as ZIP exports) cannot mix data across an account switch.

## Email Authentication and Client PBKDF2 Proofs

Daymerit avoids sending raw user passwords over the wire, while **not** being end-to-end encrypted (the server still stores plaintext calendar data and wraps the password proof):

1. **Salt lookup (`POST /api/auth/password-init`)**: Given an email address, the server returns the stored 32-hex-character salt for `pbkdf2-hmac-v1` accounts, or a deterministic HMAC-derived **decoy salt** (`decoySalt(env, email)` using `PASSWORD_PEPPER`) for unknown or legacy accounts so callers cannot enumerate registered emails.
2. **Client key derivation ([src/shared/password-kdf.ts](https://github.com/werreour/daymerit/blob/main/src/shared/password-kdf.ts))**: The browser runs `PBKDF2-HMAC-SHA256` with `600,000` iterations and 256-bit output over the password and salt, producing a 64-hex-character `clientHash`.
3. **Server pepper wrapping ([src/server/core/passwords.ts](https://github.com/werreour/daymerit/blob/main/src/server/core/passwords.ts))**: The Worker computes `HMAC-SHA256(PASSWORD_PEPPER, "wrap:" + clientHash)` and compares it in constant time (`sameSecret`) against `account_emails.password_hash`.
4. **Password strength check ([src/client/auth/password-strength.ts](https://github.com/werreour/daymerit/blob/main/src/client/auth/password-strength.ts))**: When choosing a new password (up to 256 characters), the client lazily downloads the fingerprinted `password-strength-<hash>.js` bundle (`@zxcvbn-ts/core` + common and English dictionaries) and requires a zxcvbn score `>= 2`.

### Email Challenges (`register`, `verify`, `attach`, `reset`, `change_email`)

All email verification, change, and recovery flows share [src/server/use-cases/auth/email-challenges.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/email-challenges.ts) and [src/server/http/auth/email.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/auth/email.ts):

- `POST /api/auth/register`, `POST /api/auth/resend`, `POST /api/auth/forgot-password`, `POST /api/account/email`, and `POST /api/account/email/change` enforce D1 rate limits before checking account/target-email existence and return `202 { "status": "check_email" }` for accepted requests.
- Each challenge stores a SHA-256 hash of a 43-character token, a fresh random `password_salt`, and an expiration timestamp (`86400s` for `register`/`verify`/`attach`/`change_email`; `1800s` for `reset`).
- The link sent by email places the token in the URL fragment (`/#email=<token>`). The client inspects it via `POST /api/auth/email/inspect` and finishes via `POST /api/auth/email/complete`.
- Completion executes atomically inside one `env.DB.batch([...])` call with active-challenge guards and single-use consumption (`used_at`).
- Completing a password reset (or legacy `legacy-scrypt` upgrade) atomically revokes all existing `browser_sessions`, marks all active `oauth_grants` revoked, marks unused `oauth_codes` used, and invalidates other unused `email_challenges` for that user.
- **Legacy Telegram guard**: If an unmigrated `legacy-scrypt` email account also has a linked Telegram account, updating it requires a recent Telegram browser session (`isRecentSession(session, userId, 'telegram')`).
- **Verified email gate**: Sessions with `auth_method === 'email'` must have `verified_at` set before accessing any account data (`verifiedEmailSession` middleware). `GET /api/profile` remains readable under `accountSession` alone, while `PATCH /api/profile` and all calendar/OAuth/linking routes enforce `verifiedEmailSession`.

## Telegram Sign-In Flow

Telegram login avoids third-party login widgets by using a browser-bound challenge confirmed inside the bot's private chat:

1. Browser calls `POST /api/auth/request` with client context (`language`, `timezone`, `screen`, `platform`).
2. Worker generates a `ritm_browser` cookie, derives `challenge = SHA-256("login-request:" + cookie).slice(0, 43)`, inserts a `pending` `browser_sessions` row valid for 10 minutes (`PENDING_SECONDS = 600`) with browser/network metadata (`CF-Connecting-IP`, Cloudflare geo/ASN fields, `User-Agent`, `Accept-Language`), and returns `{ status: "pending", expiresAt, botUrl }`.
3. User opens `https://t.me/<bot>?start=auth_<challenge>` and sends `/start auth_<challenge>`.
4. Bot calls `inspectTelegramAuth()` ([src/server/use-cases/auth/telegram-approval.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/telegram-approval.ts)), which claims the pending session for that Telegram user ID (preventing another Telegram user from hijacking it) and replies with browser/device details plus **Approve** / **Decline** inline buttons (`auth:approve:<challenge>` / `auth:deny:<challenge>`).
5. Clicking **Approve** resolves or creates the canonical account via `telegramAccount()` (using the numeric Telegram ID if unreserved, or `acct_<uuid>` if that numeric ID is already reserved), marks the session `approved` for 30 days, and removes the inline keyboard.
6. The browser polls `GET /api/auth/status` until status becomes `approved`, `denied`, or `expired`.

## Account Linking and Empty-Account Adoption

- **Attaching email to a Telegram account**: Requires a recent session (`POST /api/account/email`), sends an `attach` challenge, and verifies a recent session again on completion (`POST /api/auth/email/complete`).
- **Linking Telegram to an email account**: Requires a recent session (`POST /api/account/telegram`), creates a `purpose = 'link'` session row, and returns a deep link + challenge polled via `GET /api/account/telegram/status?challenge=...`.
- **No merging of populated calendars**: When the Telegram user approves a link (`approveTelegramLink` in [src/server/use-cases/auth/link-telegram.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/link-telegram.ts)):
  - If the Telegram ID has no existing Daymerit account, it links directly to the signed-in email account.
  - If the Telegram ID already owns a Daymerit account **without** an email address, and the signed-in email account is completely **empty** (zero events, zero bot turns, zero bot threads, zero active OAuth grants, untouched guide `version <= 1`, and no saved custom point target in `user_targets`), Daymerit performs an atomic **empty-account adoption** (`approveEmptyAccountAdoption` in [src/server/models/linking.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/linking.ts)): it moves the email and browser sessions onto the Telegram account and deletes the empty orphan account. A saved custom target prevents empty-account adoption.
  - If both accounts have data (or the Telegram account already has an email), linking is rejected with `409`—existing calendars are never merged.
- **Disconnecting Telegram (`DELETE /api/account/telegram`)**: Requires a recent session and a **verified email** (so users cannot lock themselves out). Enforces an atomic SQL guard (`EXISTS (SELECT 1 FROM account_emails WHERE user_id = ? AND verified_at IS NOT NULL)`) symmetric with `DELETE /api/account/email` (`400` on pre-check; `409` if raced with email removal), deletes the `linked_accounts` row, and deletes all Telegram-authenticated `browser_sessions`.

## Email Change, Email Removal, and Account Deletion

Self-service email lifecycle and account deletion handlers live in [src/server/http/auth/linking.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/auth/linking.ts) with shared schemas and localized confirmation phrases in [src/shared/account-api.ts](https://github.com/werreour/daymerit/blob/main/src/shared/account-api.ts):

- **Changing email (`POST /api/account/email/change`)**: Requires a verified email, a recent session (`900s`), and `emailAttachBurst` + `enforceEmailAttachLimits` rate limits. Accepts `{ email, language? }` (falling back to `user.language`), rejects unverified accounts (`409`) or matching current email (`400`), and returns `202 { "status": "check_email" }` even if the target address is already linked to another account (anti-enumeration, without sending mail). Otherwise it delivers a 10-locale `change_email` verification link (`/#email=<token>`) to the new address while keeping the current email active until verified. Inspecting the token (`POST /api/auth/email/inspect`) returns `{ purpose: "change_email", language, salt, settingPassword, email }` (`settingPassword: true` only for unmigrated `legacy-scrypt` accounts; `409` if claimed concurrently; `410` if expired/invalid). Completing the challenge (`POST /api/auth/email/complete`) requires a recent session and current password proof (`pbkdf2-hmac-v1`), atomically swaps `account_emails.email` and updates `verified_at`, invalidates other pending `email_challenges` for that user, rotates the `ritm_browser` cookie, and returns `409` if another account claimed the address in a race.
- **Removing email (`DELETE /api/account/email`)**: Requires a recent session (`900s`) and a linked Telegram account (`409` otherwise); any attached email—verified or unverified—can be removed as long as Telegram stays linked. Atomically guarded in SQL on `EXISTS (SELECT 1 FROM linked_accounts WHERE user_id = ? AND provider = 'telegram')`—symmetric with the verified-email guard on `DELETE /api/account/telegram` so concurrent removal of both sign-in methods cannot lock out an account. Deletes `account_emails`, purges `email_challenges`, revokes other `auth_method = 'email'` sessions, and transitions the caller's active `'email'` session to `auth_method = 'telegram'` so the session continues passing `verifiedEmailSession`.
- **Deleting an account (`DELETE /api/account`)**: Requires a verified session, a recent session (`900s`), and `{ confirmation }` matching `'delete my account'` or any of the ten localized confirmation phrases in `ACCOUNT_DELETE_CONFIRMATION_PHRASES` ([src/shared/account-api.ts](https://github.com/werreour/daymerit/blob/main/src/shared/account-api.ts), trimmed and case-insensitive). `deleteAccount()` in [src/server/models/users.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts) atomically purges all rows for the account across all 18 tenant-scoped tables in a single `env.DB.batch`—deleting `events` before `user_daily_summaries`, `user_monthly_summaries`, and `user_revisions` so event-delete triggers cannot recreate rows, followed by `user_rubrics`, `user_targets`, `oauth_tokens`, `oauth_grants`, `oauth_codes`, `mcp_tokens`, `email_challenges`, `browser_sessions`, `account_emails`, `linked_accounts`, `bot_operations` (matched via `json_extract(arguments, '$.userId')`), `bot_turns`, `bot_threads`, and `users`—then clears the `ritm_browser` cookie (`Max-Age=0`). Concurrent writes and existing cookies, OAuth tokens, and MCP tokens fail closed immediately.
