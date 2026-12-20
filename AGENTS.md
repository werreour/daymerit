# Working on Daymerit

These instructions apply throughout this repository. Read the relevant [architecture docs](docs/architecture/overview.md) and [testing guide](docs/contributing/testing-and-ci.md) before changing behavior.

## Project map

- `src/client/`: Preact, Signals stores, typed API client, i18next catalogs, and colocated Linaria styles.
- `src/browser/` holds shared UI, language and theme code. `src/site/` builds the pre-rendered landing and English legal pages. The public Worker uses only static assets and the narrow metrics binding.
- `src/stats/` has a separate owner dashboard, host-only session cookie and same-origin API on the same D1. Keep the analytics token there. Only the app registers a service worker.
- `src/server/`: Hono HTTP handlers/middleware, application use cases, and account-scoped Drizzle models.
- Keep external HTTP calls and provider formats in `src/server/integrations/`. Reuse the messenger interfaces and shared HTTP helpers. Keep Cloudflare analytics in `src/stats/server/cloudflare.ts` and delivery decisions in use cases.
- Backend translations live in `src/server/i18n/locales/`, one JSON file per language. Keep translations used by both server and browser in `src/shared/i18n/`.
- `src/server/routes.ts`: the app HTTP route map. The dashboard routes live in `src/stats/server/routes.ts`. Keep authentication, authorization, origin checks, and rate limits visible here.
- `src/shared/`: browser/server contracts and Zod validation. `src/sw/`: separate browser, worker, and shared service-worker modules.
- `migrations/`: authoritative, ordered D1 schema history. `scripts/`: build, development, checks, and release tools.
- `tests/`: isolated Vitest suites, Playwright flows, and a fake-service HTTP server. `docs/`: canonical Markdown; `docs-site/`: the static documentation renderer.

## Code and data rules

- Keep strict TypeScript, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`. Validate external input with Zod; do not cast away uncertainty.
- Use braces for every branch, template strings, named awaited results before conditions, short cohesive functions, and shallow nesting. ESLint enforces the concrete limits.
- Keep source identifiers, comments, and internal messages English. Preserve the ten UI translations; Terms and Privacy stay English. Scoring guides and new events follow the account's preferred language when starting fresh or continue in their existing language, unless the user explicitly instructs another language or a multilingual format; event edits preserve the event's existing language unless asked to change it.
- Prefer existing framework/library capabilities over custom parsers and infrastructure. Keep the resolved layer boundaries and runtime-cycle checks passing.
- Bind the account in trusted server code before calling models/tools. MCP and bot tools describe **what**, never **whose** data to access. Never accept model-selected account IDs.
- Events are identified by `(user_id, id)`. Scope every read, mutation, cursor, revision, receipt, and export to the authenticated account.
- Prefer named imports and colocated `@linaria/react` styled components for individual UI elements. Share repeated controls in `src/client/ui/`, visual tokens in theme CSS and responsive thresholds in `src/browser/styles/breakpoints.ts`. Reserve `css` for composition, global rules and selectors that cannot live on one element.
- Prefer Drizzle’s typed schema and query builders for application reads and writes, including joins, subqueries, conditional updates, upserts, returning rows and D1 batches. When changing a query, replace handwritten SQL where Drizzle can preserve its semantics and cost. Use small parameterized `sql` fragments with schema references for unsupported expressions.
- Keep a full handwritten statement only for a concrete requirement the builder cannot meet, and explain the reason beside it. Preserve account scoping, atomic claims, fencing, batch order, bounded indexed access and keyset pagination. Check generated SQL and query plans on sensitive paths. Avoid extra round trips, offset pagination and history scans. Keep migrations and trigger definitions in SQL.
- Design every production deployment for zero downtime. Keep the site, APIs, bots, webhooks, queues and scheduled jobs available through checks, migrations and rollout. Never put the service into maintenance mode for a deployment.
- Keep old and new Workers, cached clients and in-flight work compatible at every step. Deploy compatible readers and queue consumers before changing writers and producers. Preserve retries and idempotency. Split incompatible changes across multiple deployments, removing old formats only after old clients, messages and retries can no longer use them.
- Add forward migrations. Never edit applied migrations. Rehearse upgrades with synthetic fixtures, including old and new code operating across each migration. Verify recovery readiness before dispatch.
- Keep public application CSS inline at build time. The app service worker hard-caches only public shell/assets; APIs, auth, OAuth, MCP, and webhook responses stay network-only.
- A release generation changes through the existing fingerprint/reset flow. Do not revalidate cached HTML or scripts on every navigation.

For a custom installation, review `src/site/terms.html` and `src/site/privacy.html` before launch and whenever registration, the service operator, data processors or support channels change. Adapt both pages to the actual service.

## Verification

- Complete [daymerit-review](.agents/skills/daymerit-review/SKILL.md) before every merge and release, including preview. Verify that the reviewed candidate matches what will be merged or deployed.
- Git hooks: `npm ci` installs Husky. Pre-commit runs formatting, lint, type and configuration checks via `check:commit`. Pre-push runs only the publication scan via `check:push` before Git LFS uploads. Both Quality and Deploy run unit and browser tests in CI.
- Root: `npm ci`, `npx playwright install chromium`, then `npm run quality` and `npm run scan:publication`.
- Docs: `npm ci --prefix docs-site`, then `npm run docs:check` and `npm run docs:build`. Use Node 24.20+ for the docs toolchain.
- Routine tests must use isolated databases and mocked Telegram, AI, and email. Never invoke paid AI or send real mail from CI.
- Add focused regression coverage for security/concurrency failures. Avoid tests that only repeat implementation details.
- Review mobile/desktop behavior, transitions, keyboard access, translations, and warm service-worker caching when relevant.

## Operational boundaries

- Never clone, dump, export, download or otherwise copy real user data, even temporarily, in part, or for backups, reviews, testing, debugging or releases. Never seed local, preview or staging environments from production. Use synthetic data only. Release authorization never grants access to user records.
- Keep recovery in Cloudflare D1 Time Travel. Check recovery readiness using metadata only (database identity, migration names and bookmark). Never restore production as a test. Any in-place recovery requires separate explicit authorization.
- Only the GitHub Actions **Deploy** workflow (`.github/workflows/deploy.yml`) may run production migrations, including initial setup and recovery fixes. Never apply them manually, through local release helpers, or from a reviewer session. Complete review and fixes before dispatch.
- `.env*`, `.dev.vars*`, private backups, browser profiles, recordings, and `output/` are private local state. Read them only for an authorized task; never print credentials or commit them.
- Keep the tracked Wrangler configuration local. Resolve installation identities from repository variables and use dedicated resources for each target.
- Remote migrations, app deployment, repository publication/history rewriting, billing changes, and outbound messages require authorization in the conversation. An explicit request supplies that authorization; do not ask again for already-authorized steps.
- Publishing documentation is separate from releasing the application. Documentation CI must not access the production database, bot, email, or AI credentials.
- PR checks require the owner's approval for the exact commit. Never execute PR code in a privileged `pull_request_target` job or give it deployment secrets.
