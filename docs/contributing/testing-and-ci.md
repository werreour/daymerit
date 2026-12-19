---
title: Testing and CI
description: Verification commands, isolated Vitest and Playwright test suites, documentation checks, and repository CI security model.
---

Every code change in Daymerit is verified locally against isolated SQLite databases and mocked external services. Routine tests and CI must **never** invoke paid AI APIs, send real emails, or connect to production infrastructure.

## Runtime Prerequisites

- **Application toolchain**: Node.js **22.16+** (`engines.node` in [package.json](https://github.com/werreour/daymerit/blob/main/package.json)).
- **Documentation toolchain**: Node.js **24.20+** for the separate Astro Starlight renderer in `docs-site/`.
- **Git LFS**: Required to fetch the `/connect` walkthrough MP4 videos tracked under `public/connect-media/*.mp4` ([.gitattributes](https://github.com/werreour/daymerit/blob/main/.gitattributes)). Configure Git LFS with `git lfs install --skip-repo` because Husky sets `core.hooksPath=.husky/_` (plain `git lfs install` fails with `Hook already exists: pre-push`). If a checkout still contains LFS pointer files, run `git lfs pull` to recover; `npm run build` and `tests/connect-media.test.ts` reject pointer files and SHA-256 filename mismatches.
- **Browser tests**: Playwright Chromium (`npx playwright install chromium`).

## Local Verification Commands

### Application Quality Suite

The Quality workflow runs the default suite with manual Siri setup, then repeats the Shortcuts browser tests with a synthetic iCloud link to exercise the walkthrough. The tests inspect the link without opening iCloud. Deploy tests the exact configuration selected for the release.

```bash
npm ci
npx playwright install chromium
npm run quality
npm run scan:publication
```

`npm run quality` runs seven checks in strict order:

1. `npm run format:check` — Prettier formatting check across the repository.
2. `npm run lint` — Type-aware ESLint ([eslint.config.mjs](https://github.com/werreour/daymerit/blob/main/eslint.config.mjs)) plus static layer boundary and runtime import cycle enforcement ([scripts/checks/architecture.ts](https://github.com/werreour/daymerit/blob/main/scripts/checks/architecture.ts)).
3. `npm run lint:docs` — Markdown linting (`markdownlint-cli2` via [.markdownlint-cli2.jsonc](https://github.com/werreour/daymerit/blob/main/.markdownlint-cli2.jsonc)) across `README.md`, `AGENTS.md`, and `docs/**/*.md`.
4. `npm run typecheck` — Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) for both `tsconfig.json` and `src/sw/tsconfig.json`.
5. `npm run check:config` — Validates the local bindings and placeholder route in `wrangler.jsonc`, disabled `workers.dev`/preview URLs, the ten-path `run_worker_first` list, the three native rate-limit bindings, Worker entry and asset paths, D1 and migration configuration, queues, dead letters, consumer limits and scheduled triggers.
6. `npm test` — Runs all isolated Vitest suites in `tests/*.test.ts` (`pool: 'forks'`, `isolate: true`, serial execution in [vitest.config.ts](https://github.com/werreour/daymerit/blob/main/vitest.config.ts)).
7. `npm run test:e2e` — Runs Playwright suites in `tests/e2e/*.spec.ts` against both `Desktop Chrome` and `Pixel 7` mobile viewports ([playwright.config.ts](https://github.com/werreour/daymerit/blob/main/playwright.config.ts)), automatically starting `npm run build && npm run dev:test` on `http://127.0.0.1:8770`.

Finally, `npm run scan:publication` verifies that no private paths, secret patterns, or local env credentials appear in tracked files, untracked publishable files, `dist/` and `docs-site/dist/`, or Git history.

### Git Hooks

`npm ci` (or `npm install`) installs Husky and precompiles the server prompts through the root `prepare` script. Hooks are versioned in `.husky/` and enabled locally via `core.hooksPath=.husky/_`.

- **Before commit**, `npm run check:commit` runs formatting, type-aware ESLint and architecture checks, Markdown lint, strict TypeScript, and configuration validation. These non-mutating checks inspect the whole working tree, including unstaged changes.
- **Before push**, `.husky/pre-push` runs `npm run check:push` to scan for private paths and secrets. With remote arguments the hook also checks for Git LFS up front and passes Git’s ref updates to `git lfs pre-push` after the scan succeeds. Bypassing the hook with `HUSKY=0` or `git push --no-verify` skips both the scan and Git LFS uploads. CI cannot fetch new videos if their LFS objects are missing.

Both hooks stop Git on failure and leave the working tree and index alone. Run `git hook run pre-commit` or `git hook run pre-push` to check a change locally. Without remote arguments the push hook skips Git LFS.

The Quality and Deploy workflows run Vitest, desktop and mobile Playwright tests and the publication scan independently with Husky disabled. Use `npm run quality` to run the full test suite locally.

### Documentation Verification

Canonical documentation lives as plain Markdown in `docs/**/*.md` and is rendered by a separate Astro Starlight project in `docs-site/` using a glob content loader (using Node 24.20+):

```bash
npm ci --prefix docs-site
npm run docs:check
npm run docs:build
```

## Test Suite Architecture

Browser scenarios can reuse `tests/e2e/support/api.ts` for typed profiles, events, account preconditions and common API routes. Register scenario-specific overrides after the base routes. For cancellation tests, create a separate `heldRequest(page)` per response, wait for `reached`, trigger cancellation, then await `release()`. The helper checks the exact request and waits for route completion. Store tests also exercise deferred operations that ignore cancellation so an old result cannot silently overwrite a new account.

- **Isolated in-memory databases**: [tests/database.ts](https://github.com/werreour/daymerit/blob/main/tests/database.ts) and [tests/support.ts](https://github.com/werreour/daymerit/blob/main/tests/support.ts) build fresh SQLite databases from `migrations/*.sql` with D1-compatible adapters and in-memory rate limits (`tests/server/rate-limit.ts`).
- **Focused regression coverage**: Suites cover security boundaries (`security.test.ts`, `security-limits.test.ts`, `tenant-boundaries.test.ts`, `route-boundaries.test.ts`), auth, account lifecycle, & bot concurrency (`account-lifecycle.test.ts`, `e2e/account-lifecycle.spec.ts`, `auth-races.test.ts`, `bot-races.test.ts`, `telegram-leases.test.ts`), client stores, clean SPA routing, deferred mobile history, and account-switch history reset (`client-stores.test.ts`), Settings Back/Forward navigation and sticky-header stability (`e2e/settings-lifecycle.spec.ts`, `e2e/settings-account-switch.spec.ts`), Apple Shortcuts & Siri (`shortcuts.test.ts`, `e2e/shortcuts.spec.ts`), first-day empty-state onboarding and spotlight tour persistence (`e2e/first-day-onboarding.spec.ts`; the shared `signup()` helper in `e2e/support/email-auth.ts` completes all four tour steps by default, with `{ completeTour: false }` for onboarding specs), OAuth & MCP (`email-oauth.test.ts`, `mcp-client.test.ts`, `mcp-protocol.test.ts`), proportional targets & guide/event language (`targets.test.ts`, `guide-language.test.ts`, `e2e/targets.spec.ts`), SQL plans and migrations (`migrations.test.ts`, `database-schema.test.ts`, `calendar-query-plans.test.ts`, `db-cost-and-cleanup.test.ts`), single-shell SPA caching, invalid-path exclusion, & media integrity (`cache-policy.test.ts`, `connect-media.test.ts`, `e2e/cache.spec.ts`), localization (`i18n.test.ts`, `translation-copy.test.ts`, `e2e/native-locale.spec.ts`), and scripts (`scripts.test.ts`).
- `telegram-replies.test.ts` covers introductions, rich text, links and splitting long replies. `telegram-cards.test.ts` covers renderer warm-up, chart output, rolling periods and delivery retries.
- `e2e/theme.spec.ts`, `multiuser.test.ts` and `database-schema.test.ts` cover theme persistence, account isolation and database constraints. `e2e/landing.spec.ts` and `e2e/landing-locales.spec.ts` exercise the scenes, fonts and translated demos. `release.test.ts` checks that local commands refuse production deployment.
- **Additional coverage** includes approval races and expiry (`identity-workflows.test.ts`), background delivery and cleanup (`background-delivery.test.ts`), mail recovery (`mail-recovery.test.ts`), Shortcuts retention (`shortcut-retention.test.ts`), bot state limits (`bot-state.test.ts`), civil dates (`civil-date.test.ts`), release rehearsal (`release.test.ts`) and browser approval, modal and generation behavior (`e2e/identity.spec.ts`, `e2e/modal-navigation.spec.ts`, `e2e/cache.spec.ts`).
- **Opt-in live AI evaluation**: `npm run test:scoring` ([tests/scoring-live.ts](https://github.com/werreour/daymerit/blob/main/tests/scoring-live.ts)) is strictly manual and excluded from `npm test` and `npm run quality`.

## Code Standards Enforced by Tooling

- Strict TypeScript with Zod validation on all external boundaries; avoid unsafe casts.
- Curly braces on all branches (`curly: 'all'`), template strings (`prefer-template`), no `else` after `return` (`no-else-return`), named awaited results before `if` conditions, max nesting depth `3`, and max function length `90` lines under `src/`, `scripts/`, and `tests/server/`.
- Single Hono route map in [src/server/routes.ts](https://github.com/werreour/daymerit/blob/main/src/server/routes.ts) (ESLint blocks `Hono` imports elsewhere under `src/server/`).
- English-only source policy (the `source/english-text` rule specifically detects Cyrillic), with UI translations in `src/client/i18n/locales/*.json`.

## CI and Documentation Publishing Model

Repository automation lives in [.github/workflows/quality.yml](https://github.com/werreour/daymerit/blob/main/.github/workflows/quality.yml) and separates untrusted pull requests from privileged operations:

- **Triggers**: Runs automatically on `push` to `main`, and manually via `workflow_dispatch` on `main` (with optional `pull_request` number and 40-character `approved_sha` inputs; leaving both empty rechecks `main`). Pull requests **never** trigger automatic CI (`pull_request` and `pull_request_target` are not used).
- **`target` (owner gate)**: Verifies the workflow is running from `refs/heads/main`, checks that `github.actor` matches `vars.PR_CI_APPROVER` (default: the repository owner), and confirms the PR is open against `main` with `pr.head.sha === approved_sha`. New PR commits require fresh approval.
- **`quality` (app checks)**: Runs on Node `22.16.0` with `contents: read`, `persist-credentials: false`, `lfs: true` (to fetch walkthrough MP4s), no PR caches, and no deployment secrets. Executes `npm ci`, `npx playwright install --with-deps chromium`, `npm run quality`, and `npm run scan:publication`, uploading `output/playwright/` on failure for 7 days. Because GitHub Actions `lfs: true` pulls from the upstream repository's LFS store, it cannot fetch new or modified LFS objects from fork PRs unless those objects are pushed to the upstream LFS store first.
- **`documentation` (docs checks & build)**: Runs on Node `24.20.0` with `contents: read` and `persist-credentials: false`, using `DOCS_SITE_URL` (default `https://docs.daymerit.io`) and a root-origin deployment. Executes `npm ci --prefix docs-site`, `npm run docs:check`, `npm run docs:build`, and `node scripts/checks/publication.ts`, and uploads `docs-site/dist` via `actions/upload-pages-artifact` only on `push` to `main`.
- **`pr-status`**: On approved PR dispatches, posts the `Daymerit / approved PR quality` commit status (`statuses: write`) summarizing both `quality` and `documentation`.
- **`publish-docs`**: Runs **only** on `push` to `main` after both `quality` and `documentation` succeed. Deploys the checked artifact to the `github-pages` environment (`pages: write`, `id-token: write`) via `actions/configure-pages` and `actions/deploy-pages`, with zero Cloudflare, Telegram, Resend, or xAI secrets. The application itself remains deployed to Cloudflare Workers separately.

### Approve a pull request

Before approval, review dependency manifests and lockfiles, scripts and workflow changes at the exact proposed SHA. Approval permits PR-supplied install and build scripts to execute on an isolated runner. The runner receives no production secrets. Failed browser runs may upload test artifacts.

Open **Actions → Quality → Run workflow** on `main`. Supply the PR number and its exact full head SHA. Personal forks default to the owner. Organization repositories must set `PR_CI_APPROVER` to a human maintainer login. A new PR commit requires another approval.

### Publish your own documentation

A push to `main` publishes the checked site only after both jobs pass. Manual runs check the code without publishing. Follow [Publish documentation with GitHub Pages](../deployment/github-pages.md) for the domain, build, sidebar and verification steps.

## Application releases

The [Deploy workflow](../deployment/github-actions.md) is a separate manual action. Choose a trusted branch and [preview](../deployment/preview.md) or [production](../deployment/production.md). Starting it authorizes automatic publication after the release checks. See [test retries and diagnostics](../deployment/github-actions.md#2-check).

### Operator setup

Configure [GitHub environments, secrets and token permissions](../deployment/environments.md) before dispatch. If a run fails, [check the last completed phase](../deployment/recovery.md). For a local rehearsal, see [Local release and dry run](../deployment/local-release.md).
