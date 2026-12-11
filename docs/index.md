---
title: Daymerit Documentation
description: Architecture, self-hosting, API, MCP, and operational documentation for the Daymerit activity calendar and scoring guide.
---

Daymerit is a private activity calendar and personal scoring guide running on Cloudflare Workers and D1. You record activities with signed point values against a Markdown-formatted scoring guide, review daily, weekly, and monthly totals in the browser, log activities through a Telegram bot or Apple Shortcuts & Siri backed by xAI, and connect external assistants over OAuth + MCP without server-side AI calls.

## How Daymerit Works

- **Web application**: A Preact and Signals client with build-time inlined Linaria CSS, localized in ten UI languages (with a localized document title and configurable proportional point targets), where scoring guides and new activities follow the account's preferred language when starting fresh or continue in their existing language unless the owner explicitly instructs another language or a multilingual format.
- **Worker backend**: A single Hono route map ([src/server/routes.ts](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts)) enforcing origin checks, session/OAuth authentication, and layered rate limits over Cloudflare D1.
- **Telegram scoring bot**: A private-chat webhook handler using durable D1 delivery leases, idempotent mutation receipts, and a two-model xAI pipeline (router/summarizer plus scoring model) with strict token, byte, and wall-clock budgets.
- **Apple Shortcuts & Siri**: A revocable per-account bearer-token endpoint at `POST /shortcuts/message` backed by the same xAI scoring pipeline, with per-user rate limits, a single-turn concurrency lease, optional `Idempotency-Key` deduplication, and clean spoken replies.
- **Remote MCP server**: Principal-bound calendar, scoring-guide, and preference/target tools at `/mcp`, authorized with OAuth authorization code + PKCE (`S256`) and direct database reads/writes.
- **Public-shell service worker**: Hard-caches immutable public build assets per release fingerprint while keeping all API, auth, OAuth, MCP, Shortcuts, and webhook traffic strictly network-only.

## Documentation Map

### Self-Hosting

- [Quickstart](self-hosting/quickstart.md): Provision your own Cloudflare Worker, D1 database, custom domain, Telegram bot, xAI key, and Resend sender, then deploy safely.
- [Configuration](self-hosting/configuration.md): Every binding in `wrangler.jsonc`, environment secret in `.env.production`, and source constant that must be replaced on a fork.
- [Email Delivery](self-hosting/email-delivery.md): Configure Resend on a dedicated sending subdomain, remove the optional `EMAIL` binding for Resend-only setups, and use local `EMAIL_PREVIEW`.
- [Local Development](self-hosting/local-development.md): Run the isolated in-memory preview server, local Wrangler D1 runtime, and local Telegram long-polling forwarder.

### Architecture

- [System Overview](architecture/overview.md): End-to-end request flow, layer boundaries enforced by static checks, and runtime responsibilities.
- [Auth and Accounts](architecture/auth-and-accounts.md): Client-side PBKDF2 password proofs, server pepper wrapping, Telegram sign-in/linking, empty-account adoption, email change/removal, self-service account deletion, and session management.
- [MCP and OAuth](architecture/mcp-and-oauth.md): Protected resource discovery, dynamic public client registration, PKCE consent flow, rotating refresh tokens, and `/mcp` execution.
- [Telegram and AI](architecture/telegram-and-ai.md): Webhook authentication, durable leases, Apple Shortcuts & Siri message turns, two-model routing/scoring, turn state compaction, and idempotent tool receipts.
- [Storage and Schema](architecture/storage-and-schema.md): D1 tables, triggers for revisions and rollups, keyset pagination indexes, and migrations `0018`–`0021`.
- [Service Worker and Caching](architecture/service-worker-and-caching.md): Canonical shell cache keys, private-parameter bypass rules, and coordinated build-fingerprint shell recovery.
- [Frontend](architecture/frontend.md): Preact + Signals stores, conditional `ETag` requests, Linaria inline CSS, i18n catalogs, Markdown sanitization, and client-side ZIP export.

### Reference

- [HTTP API Reference](reference/api.md): Browser API, OAuth, discovery, Apple Shortcuts, webhook, and MCP endpoints with request/response contracts.
- [MCP Tools Reference](reference/mcp-tools.md): Exact tool names, scopes, schemas, optimistic concurrency versions, and return shapes.
- [Limits and Budgets](reference/limits.md): Rate limits, payload caps, pagination limits, password/token lifetimes, and AI turn budgets.

### Operations and Contributing

- [Backups and Upgrades](operations/backups-and-upgrades.md): D1 backup/restore verification, migration `0018` upgrade procedure, and manual operator workflows.
- [Security Model](operations/security-model.md): Trust boundaries, tenant isolation, non-E2E storage reality, and CSP/origin protections.
- [Troubleshooting](operations/troubleshooting.md): Common deployment, webhook, OAuth, email, and service-worker failure modes.
- [Testing and CI](contributing/testing-and-ci.md): Local quality gates, isolated Vitest/Playwright suites, publication scanning, and repository CI model.

## Current Boundaries

Daymerit is designed with explicit operational limits rather than hidden automation:

- **Not end-to-end encrypted**: The Worker, D1 database, Resend, Telegram, and (when using the bot or Apple Shortcuts) xAI process relevant data to carry out requests.
- **No WhatsApp support**: The profile payload explicitly reports `whatsapp: { implemented: false, linked: false }`.
- **No offline data sync**: The service worker caches only the public app shell and icons; private calendar data always comes from the network.
- **No automated backup or maintenance mode**: Backups, upgrade write pauses, and advance shutdown/inactivity notices are manual operator procedures (users can export Markdown ZIP archives and permanently delete their own accounts from Settings).
