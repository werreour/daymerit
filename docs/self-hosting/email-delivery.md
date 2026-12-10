---
title: Email Delivery
description: Configuring Resend on a dedicated sending subdomain, removing the optional EMAIL binding, and testing locally with EMAIL_PREVIEW.
---

Daymerit sends transactional emails only for account verification, attaching an email address to an existing account, changing a verified email address, and password recovery ([src/server/use-cases/auth/email-challenges.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/email-challenges.ts)). Every link uses a URL fragment (`<origin>/#email=<token>`) so the secret token is never sent in HTTP request paths, query strings, or server access logs.

## Transport Selection Order

[src/server/use-cases/auth/mail.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/mail.ts) evaluates mail transports in a strict order:

1. **Local preview (`EMAIL_PREVIEW=true` on `localhost` or `127.0.0.1`)**: Stores the message in the `local_email_preview` D1 table (keeping the latest 20 entries) and never contacts Resend or Cloudflare Email Service.
2. **Resend (`RESEND_API_KEY` set)**: Sends a single `POST https://api.resend.com/emails` request with a 10-second timeout, `redirect: 'manual'`, and an opaque `Idempotency-Key` derived from `SHA-256([from.email, to, subject, text])`.
3. **Optional Cloudflare Email binding (`env.EMAIL`)**: Used only when `RESEND_API_KEY` is unset. If `RESEND_API_KEY` is set and the Resend request fails, Daymerit **does not retry and does not fall back** to `env.EMAIL`; it deletes the un-delivered `email_challenges` row and returns `503`.
4. **Unconfigured**: If neither `RESEND_API_KEY` nor `env.EMAIL` is present (outside local preview), `sendAccountEmail()` fails with `503 Email delivery is not configured.`

## Recommended Production Setup: Resend-Only

Use a dedicated **sending subdomain** (for example `mail.example.com` or `automation.example.com`) rather than your root domain. This isolates transactional mail reputation and DNS records (SPF, DKIM, and return-path records) from any human mailbox hosted on your apex domain.

### 1. Verify Your Sending Subdomain in Resend

1. Add your sending subdomain (e.g. `mail.example.com`) in Resend and publish the DNS records Resend provides in Cloudflare DNS.
2. Wait until domain verification succeeds for DKIM and SPF.
3. Create a **sending-only** Resend API key restricted to that sending subdomain.

### 2. Remove the Optional `EMAIL` Binding in `wrangler.jsonc`

The upstream [wrangler.jsonc](https://github.com/werreour/daymerit/blob/main/wrangler.jsonc) includes an optional `send_email` block referencing the upstream sender address. For a Resend-only deployment, remove the entire `send_email` section:

```jsonc
// Remove this optional block when using Resend exclusively:
// "send_email": [
//   {
//     "name": "EMAIL",
//     "allowed_sender_addresses": ["noreply@automation.daymerit.io"]
//   }
// ],
```

`scripts/release/worker-config.ts` does not require `send_email`, so `npm run check:config` and `npm run preflight` pass without it.

### 3. Set `EMAIL_FROM` and `RESEND_API_KEY` in `.env.production`

```dotenv
EMAIL_FROM=My Calendar <noreply@mail.example.com>
RESEND_API_KEY=<YOUR_RESEND_SENDING_KEY>
```

`configuredSender()` parses either `Display Name <address@subdomain>` or a bare `address@subdomain`. If `EMAIL_FROM` is omitted, both `scripts/release/deploy.ts` and `src/server/use-cases/auth/mail.ts` fall back to the upstream address (`Daymerit <noreply@automation.daymerit.io>`), which Resend will reject for your domain.

### 4. Test Delivery After Deploying

After `npm run deploy`, register or trigger a password reset to an address you control and confirm:

- The email arrives from your configured `EMAIL_FROM` subdomain.
- The verification link points to `<PUBLIC_URL>/#email=<43-char-token>`.
- Clicking the link opens the password setup/verification form. Submitting the form completes the challenge and signs you in; opening the link alone does not consume it.

## Email Copy, Localization, and Lifetimes

- Verification, registration, email-attachment, and email-change (`change_email`) challenges expire after **24 hours** (`86400` seconds).
- Password-reset challenges expire after **30 minutes** (`1800` seconds).
- Email subject, intro, and footer are translated into all ten supported UI languages in [src/server/use-cases/auth/email-copy.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/email-copy.ts).
- Registration, resend, forgot-password, email-attachment, and email-change endpoints return `202 { "status": "check_email" }` for accepted requests after rate-limit checks so callers cannot enumerate existing accounts.
- Outbound mail sends are rate-limited in D1 before account lookup: 20/hour per IP, 1/minute per email address, and 5/hour per email address (plus 5/hour per user for email attachment and email change).

## Local Development with `EMAIL_PREVIEW`

In local development, `npm run dev` passes `--var EMAIL_PREVIEW:true --var PUBLIC_URL:http://127.0.0.1:8766` to Wrangler, and `npm run dev:test` sets `EMAIL_PREVIEW: 'true'` in memory.

When `EMAIL_PREVIEW === 'true'` and the request hostname is `localhost` or `127.0.0.1`:

- `sendAccountEmail()` inserts the outgoing message into `local_email_preview` and never makes an outbound network call.
- `GET /api/auth/email-preview` returns `{ "messages": [{ "recipient", "subject", "text" }] }` (newest first, capped at 20 rows).
- Outside localhost or without `EMAIL_PREVIEW=true`, `GET /api/auth/email-preview` returns `404`.
- `npm run preflight` fails with an error if `EMAIL_PREVIEW=true` is set in `.env.production`.

```bash
curl -s http://127.0.0.1:8766/api/auth/email-preview
```

Copy the `/#email=...` link from `text` into your browser to complete registration, attachment, email change, or password reset locally without sending real mail.
