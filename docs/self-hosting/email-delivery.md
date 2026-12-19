---
title: Email Delivery
description: Configuring Resend on a dedicated sending subdomain, and testing locally with EMAIL_PREVIEW.
---

Daymerit sends verification links, password recovery links, identity approvals and completion notices for email changes, removals and account deletion ([src/server/use-cases/auth/email-challenges.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/email-challenges.ts)). Every link uses a URL fragment (`<origin>/#email=<token>`) so the secret token is never sent in HTTP request paths, query strings, or server access logs.

## Background delivery

Configure a dedicated `MAIL_QUEUE` and dead-letter queue per environment. Registration and recovery reserve their limits, store a short-lived request in `mail_jobs` and send its opaque ID and environment generation to the queue. A `202` response confirms handoff. The consumer checks whether the recipient qualifies. Handoff failure produces the same `503` for known and unknown accounts.

A delivery claim lasts 30 seconds. The consumer permits three attempts for links and codes and removes failed unsent links. Retries reuse a token derived from the work ID and server secret. Resend uses a stable idempotency key. Monitor dead-letter counts without logging addresses, links or message bodies.

Email change and removal notices use a separate retry budget. The five-minute recovery task can resume delivery after a failed handoff or an expired claim. After a provider failure the next attempt is due in five minutes. The delay doubles up to four hours. Delivery stops on success, after 17 attempts or at the 48-hour expiry, whichever comes first.

Email changes and removals write final notices in the mutation batch. Account deletion clears pending jobs, then attempts a single direct notice to the verified address after commit. No deletion notice is queued or retried. A failed queue handoff leaves a recoverable outbox row for the recovery task that runs every five minutes. Notice delivery data expires after 48 hours. Other queued requests expire after ten minutes, independently of the verification link lifetime.

## How delivery works

[src/server/use-cases/auth/mail.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/mail.ts) selects delivery based on the environment.

1. **Local preview (`EMAIL_PREVIEW=true` on `localhost` or `127.0.0.1`)**: Stores the message in the `local_email_preview` D1 table (keeping the latest 20 entries) and never contacts Resend.
2. **Resend** requires `RESEND_API_KEY` and a valid `EMAIL_FROM`. Each attempt sends a single `POST https://api.resend.com/emails` request with a 10-second timeout, `redirect: 'manual'`, and an opaque `Idempotency-Key` derived from `SHA-256([from.email, to, subject, text, id])`.
3. **Unconfigured** — Outside local mail preview, a missing sender or key causes delivery to fail. For queued delivery this happens in the consumer, after the browser has received its response. Check queue retries, dead letters and Workers Logs. A missing `MAIL_QUEUE` binding and a failed handoff both return HTTP `503` with `MAIL_SEND_FAILED` for ordinary mail requests. The local harness delivers inline and reports failures through the same response.

## Configure Resend

Use a dedicated **sending subdomain** (for example `mail.example.com` or `automation.example.com`) rather than your root domain. This isolates transactional mail reputation and DNS records (SPF, DKIM, and return-path records) from any human mailbox hosted on your apex domain.

### 1. Verify Your Sending Subdomain in Resend

1. Add your sending subdomain (e.g. `mail.example.com`) in Resend and publish the DNS records Resend provides in Cloudflare DNS.
2. Wait until domain verification succeeds for DKIM and SPF.
3. Create a **sending-only** Resend API key restricted to that sending subdomain.

### 2. Set `EMAIL_FROM` and `RESEND_API_KEY` in the release environment

Open **Settings → Environments** and select the target. Add two [environment secrets](../deployment/environments.md#environment-secrets).

- Set `EMAIL_FROM` to a verified sender such as `My Calendar <noreply@mail.example.com>` or a bare address. A bare address uses the display name `Daymerit`.
- Set `RESEND_API_KEY` to the sending-only key for that domain.

Both production and [preview](../deployment/preview.md) require these settings. You can reuse a verified sending domain with a separate address and key. The preview recipient restriction is independent of this sender.

### 3. Test Delivery After Deploying

For production, check the sender settings and [public endpoints](../deployment/production.md#verify-the-live-service). Keep delivery tests on [preview](../deployment/preview.md).

After [Deploy](../deployment/github-actions.md) succeeds on preview, register a test address you control in the allowed domain or request a reset for a synthetic account there. Check the following.

- The email arrives from your configured `EMAIL_FROM` subdomain.
- The link uses the preview origin. For example, with `PUBLIC_URL=https://calendar.example.org`, expect `https://preview.calendar.example.org/#email=<43-char-token>`.
- Clicking the link opens the password setup/verification form. Submitting the form completes the challenge and signs you in; opening the link alone does not consume it.

## Email Copy, Localization, and Lifetimes

- Verification, registration, email-attachment, and email-change (`change_email`) challenges expire after **24 hours** (`86400` seconds).
- Password-reset challenges expire after **30 minutes** (`1800` seconds).
- Email subject, intro, and footer are translated into all ten supported UI languages in [src/server/use-cases/auth/email-copy.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/auth/email-copy.ts).
- Registration, resend, forgot-password, email attachment and the second phase of email change return `202 { "status": "check_email" }` for accepted requests after rate-limit checks so callers cannot enumerate existing accounts.
- Outbound mail sends are rate-limited in D1 before account lookup: 20/hour per IP, 1/minute per email address, and 5/hour per email address. Reset requests also require at least 180 seconds between sends. Email attachment and email change have an additional limit of five requests per hour per account.

## Local Development with `EMAIL_PREVIEW`

In local development, `npm run dev` passes `--var EMAIL_PREVIEW:true --var PUBLIC_URL:http://127.0.0.1:8766` to Wrangler, and `npm run dev:test` sets `EMAIL_PREVIEW: 'true'` in memory.

When `EMAIL_PREVIEW === 'true'` and the request hostname is `localhost` or `127.0.0.1`:

- `sendAccountEmail()` inserts the outgoing message into `local_email_preview` and never makes an outbound network call.
- `GET /api/auth/email-preview` returns `{ "messages": [{ "recipient", "subject", "text" }] }` (newest first, capped at 20 rows).
- Outside localhost or without `EMAIL_PREVIEW=true`, `GET /api/auth/email-preview` returns `404`.
- `npm run preflight` fails with an error if `EMAIL_PREVIEW=true` is set in the release environment.

```bash
curl -s http://127.0.0.1:8766/api/auth/email-preview
```

Copy the `/#email=...` link from `text` into your browser to complete registration, attachment, email change, or password reset locally without sending real mail.
