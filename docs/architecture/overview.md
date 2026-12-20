---
title: System Overview
description: High-level architecture, request routing, enforced layer boundaries, and runtime components of Daymerit.
---

Daymerit has three independently built Cloudflare Workers. The calendar Worker owns the app routes, queues, scheduled jobs and bot integrations. The dashboard shares the D1 database and authentication code with the app, and issues separate sessions. The public site has a single service binding for aggregate arrival and campaign metrics.

| Worker                    | Browser assets        | Request handling                                                                                                                           |
| ------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| App at `PUBLIC_URL`       | `dist/`               | [Calendar, auth and protocol routes](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts), D1 and queues                   |
| Public site at `INFO_URL` | `output/build/site/`  | [Landing and metrics](https://github.com/werreour/daymerit/blob/main/src/site/worker.ts), static Terms and Privacy                         |
| Dashboard at `STATS_URL`  | `output/build/stats/` | [Owner login and reports](https://github.com/werreour/daymerit/blob/main/src/stats/server/routes.ts), D1 and optional Cloudflare reporting |

## Runtime Topology

```text
Browser / Assistant / Apple Shortcuts / Telegram / WhatsApp / Discord
  │
  ├─ Static calendar shell, icons, app.js and connection walkthroughs
  │    └─ Served by Cloudflare Workers Assets (public/_headers)
  │       └─ Cached on client by /sw.js (public shell only)
  │
  └─ Worker-first paths (run_worker_first in wrangler.jsonc)
       ├─ /                   -> App HTML and optional aggregate referral counts
       ├─ /api/*             -> Same-origin + cookie session + verified email gate -> D1
       ├─ /oauth/*           -> Optional same-origin + OAuth + PKCE S256           -> D1
       ├─ /.well-known/*     -> OAuth protected-resource & AS metadata
       ├─ /mcp               -> Bearer access token (principal-bound)              -> D1 (no xAI)
       ├─ /shortcuts/message -> Bearer dm_sc_ token (hashed) + per-user lease      -> D1 + xAI
       ├─ /webhook/whatsapp  -> Meta signature -> D1 + scoring queue -> xAI + WhatsApp
       ├─ /webhook/discord   -> Signed interactions -> Discord Gateway Durable Object -> D1 + scoring queue
       └─ /webhook           -> Telegram secret + D1 -> inline controls or scoring queue -> xAI + Telegram
```

Static assets are served directly by Cloudflare Workers Assets unless the path matches `assets.run_worker_first` (`["/api/*", "/", "/webhook", "/webhook/whatsapp", "/webhook/discord", "/mcp", "/shortcuts/message", "/oauth/*", "/.well-known/*"]`). If a request falls through in `routes.ts`, recognized SPA paths (`isAppShellRoute()` in [src/shared/app-routes.ts](https://github.com/werreour/daymerit/blob/main/src/shared/app-routes.ts)) on `GET`/`HEAD` rewrite to `/` through `c.env.ASSETS.fetch(...)` so deep links serve the single public app shell; all other paths delegate the original request to `c.env.ASSETS.fetch(c.req.raw)` (returning normal static assets or `404`). Eligible calendar deep links contribute to the same referral counts as the app root and landing page.

## Repository Layers and Static Enforcement

Daymerit enforces directional module boundaries and forbids runtime import cycles via [scripts/checks/architecture.ts](https://github.com/werreour/daymerit/blob/main/scripts/checks/architecture.ts) (executed during `npm run lint`):

| Layer         | Directory           | Allowed Runtime Imports                        |
| ------------- | ------------------- | ---------------------------------------------- |
| Client        | `src/client/`       | `client`, `browser`, `shared`, `sw/browser`    |
| Browser       | `src/browser/`      | `browser`, `shared`                            |
| Site          | `src/site/`         | `site`, `browser`, `shared`                    |
| Dashboard UI  | `src/stats/client/` | `stats/client`, `browser`, `shared`            |
| Dashboard API | `src/stats/server/` | `stats/server`, `server`, `shared`             |
| Server        | `src/server/`       | `server`, `shared`                             |
| Shared        | `src/shared/`       | `shared`                                       |
| SW Browser    | `src/sw/browser/`   | `browser`, `sw/browser`, `sw/shared`, `shared` |
| SW Worker     | `src/sw/worker/`    | `sw/worker`, `sw/shared`, `shared`             |
| SW Shared     | `src/sw/shared/`    | `sw/shared`, `shared`                          |

Inside `src/server/`, additional server-internal rules are enforced statically:

- `core/` cannot depend on `models/`, `integrations/`, `use-cases/`, or `http/`.
- `models/` cannot depend on `integrations/`, `use-cases/` or `http/`.
- `integrations/` can use its own modules, `core/` and shared code. Each provider client owns URLs, payloads, response validation, timeouts and provider errors. Telegram uses grammY plus a bounded download for audio. Discord and WhatsApp share the direct reply flow. The application owns delivery order, retry decisions, usage accounting and transcript selection.
- Application code calls clients for external HTTP requests. The dashboard keeps its Cloudflare GraphQL client in `src/stats/server/cloudflare.ts` and shares HTTP helpers with the app. Worker bindings and internal routing stay in their respective handlers.
- `i18n/` depends only on its own modules and shared code. Backend messages live in `src/server/i18n/locales/<language>.json` under bot, email, identity, Discord, introduction and unit sections. Copy also used by the browser stays in `src/shared/i18n/`.
- `use-cases/` cannot depend on `http/`.
- Direct `env.DB.prepare()` statements belong in `models/`. The architecture check flags these calls elsewhere on the server. Application operations may still submit atomic batches built by the models.
- `http/` cannot import `models/orm/` directly (HTTP handlers go through models and use cases).
- ESLint ([eslint.config.mjs](https://github.com/werreour/daymerit/blob/main/eslint.config.mjs)) forbids constructing `new Hono()` or importing `Hono` anywhere under `src/server/` except [src/server/routes.ts](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts).

## Core Architectural Invariants

1. **Trusted principal binding**: Every authenticated flow resolves the account ID in trusted server code (`accountSession` for browser cookies, `mcpOAuth` for OAuth bearer tokens, `shortcutBearer` for Apple Shortcuts tokens, `telegramRegistration` for Telegram private chats, or a verified WhatsApp or Discord sender and its linked account) and constructs an account-bound service (`new Calendar(env, userId)`, `new BotStore(env, userId)`, or `new TargetStore(env, userId)` in `src/server/models/targets.ts`). Request bodies and AI/MCP tool schemas never accept a user or account selector.
2. **Composite tenant ownership**: Calendar activities are keyed by `(user_id, id)` in D1 (since migration `0018`). Every query, revision tag, cursor, summary rollup, target setting, and export precondition scopes to the authenticated account.
3. **Language-preserving guides and activities, localized UI**: Neither scoring guides nor calendar activities are restricted to English. Both scoring guides and new events follow the account's preferred language when starting fresh or continue in their existing language, unless the owner explicitly instructs another language or a multilingual format; event edits preserve the event's existing language unless asked to change it. The web UI (including `document.title`), email templates, and Telegram auth/error copy support ten locales (`en`, `zh`, `es`, `fr`, `pt`, `ru`, `de`, `ja`, `it`, `uk`). Terms and Privacy notices remain English.
4. **Background work** uses separate scoring and mail queues with dead-letter queues. The Worker accepts HTTP requests, consumes work IDs against D1 and runs cleanup and scoring and mail recovery every five minutes. A second schedule prunes bot history at 03:00 UTC. Telegram controls bypass scoring. Per-account ordering, delivery leases and transactional write receipts live in D1. Shortcuts holds its own lease through deferred memory persistence.
5. **Direct MCP without server-side AI**: MCP tool calls at `/mcp` execute directly against `Calendar` and D1. Daymerit never calls xAI for MCP traffic or browser calendar views.
6. **Public-only client caching**: Wrapped API, auth, OAuth, MCP, and Apple Shortcuts responses carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` ([src/server/http/responses.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/responses.ts)). Only public build artifacts enter the service-worker cache.

## Deep Dives

- [Auth and Accounts](auth-and-accounts.md)
- [MCP and OAuth](mcp-and-oauth.md)
- [Telegram and AI](telegram-and-ai.md)
- [Storage and Schema](storage-and-schema.md)
- [Service Worker and Caching](service-worker-and-caching.md)
- [Frontend](frontend.md)
