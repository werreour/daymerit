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
5. `npm run check:config` — Validates `wrangler.jsonc` against `DEFAULT_PUBLIC_URL`, disabled `workers.dev`/preview URLs, the six-path `run_worker_first` list, and the three native rate-limit bindings.
6. `npm test` — Runs all isolated Vitest suites in `tests/*.test.ts` (`pool: 'forks'`, `isolate: true`, serial execution in [vitest.config.ts](https://github.com/werreour/daymerit/blob/main/vitest.config.ts)).
7. `npm run test:e2e` — Runs Playwright suites in `tests/e2e/*.spec.ts` against both `Desktop Chrome` and `Pixel 7` mobile viewports ([playwright.config.ts](https://github.com/werreour/daymerit/blob/main/playwright.config.ts)), automatically starting `npm run build && npm run dev:test` on `http://127.0.0.1:8770`.

Finally, `npm run scan:publication` verifies that no private paths, secret patterns, or local env credentials appear in tracked files, untracked publishable files, `dist/` and `docs-site/dist/`, or Git history.

### Git Hooks

`npm ci` (or `npm install`) installs Husky through the root `prepare` script. Hooks are versioned in `.husky/` and enabled locally via `core.hooksPath=.husky/_`.

- **Before commit**: `npm run check:commit` runs formatting, type-aware ESLint and architecture checks, Markdown lint, strict TypeScript, and configuration validation. These non-mutating checks inspect the whole working tree, including unstaged changes.
- **Before push**: On real `git push` invocations, `.husky/pre-push` checks for `git-lfs` first so a missing installation fails fast, then runs `npm run check:push` (isolated unit/integration tests, desktop/mobile Playwright tests including the production build, and the publication scan), and finally runs `git lfs pre-push "$@"` to upload tracked walkthrough videos (both LFS steps are skipped when running `git hook run pre-push` without remote arguments). Install Chromium with `npx playwright install chromium` before the first push. Do not bypass the hook with `HUSKY=0` or `git push --no-verify` when pushing media changes—doing so also skips the `git lfs pre-push` upload.

Both hooks stop Git on failure and never invoke paid AI, send real email, deploy, or access production data. They do not stage or rewrite files. Hook checks can also be run manually with `git hook run pre-commit` and `git hook run pre-push`, without creating a commit or pushing. CI sets `HUSKY=0` and runs the required checks explicitly.

### Documentation Verification

Canonical documentation lives as plain Markdown in `docs/**/*.md` and is rendered by a separate Astro Starlight project in `docs-site/` using a glob content loader (using Node 24.20+):

```bash
npm ci --prefix docs-site
npm run docs:check
npm run docs:build
```

## Test Suite Architecture

- **Isolated in-memory databases**: [tests/database.ts](https://github.com/werreour/daymerit/blob/main/tests/database.ts) and [tests/support.ts](https://github.com/werreour/daymerit/blob/main/tests/support.ts) build fresh SQLite databases from `migrations/*.sql` with D1-compatible adapters and in-memory rate limits (`tests/server/rate-limit.ts`).
- **Focused regression coverage**: Suites cover security boundaries (`security.test.ts`, `security-limits.test.ts`, `tenant-boundaries.test.ts`, `route-boundaries.test.ts`), auth, account lifecycle, & bot concurrency (`account-lifecycle.test.ts`, `e2e/account-lifecycle.spec.ts`, `auth-races.test.ts`, `bot-races.test.ts`, `telegram-leases.test.ts`), client stores, clean SPA routing, deferred mobile history, and account-switch history reset (`client-stores.test.ts`), Settings Back/Forward navigation and sticky-header stability (`e2e/settings-lifecycle.spec.ts`, `e2e/settings-account-switch.spec.ts`), Apple Shortcuts & Siri (`shortcuts.test.ts`, `e2e/shortcuts.spec.ts`), first-day empty-state onboarding and spotlight tour persistence (`e2e/first-day-onboarding.spec.ts`; the shared `signup()` helper in `e2e/support/email-auth.ts` pre-dismisses the spotlight tour by default, with `{ dismissTour: false }` for onboarding specs), OAuth & MCP (`email-oauth.test.ts`, `mcp-client.test.ts`, `mcp-protocol.test.ts`), proportional targets & guide/event language (`targets.test.ts`, `guide-language.test.ts`, `e2e/targets.spec.ts`), SQL plans and migrations (`migrations.test.ts`, `database-schema.test.ts`, `calendar-query-plans.test.ts`, `db-cost-and-cleanup.test.ts`), single-shell SPA caching, invalid-path exclusion, & media integrity (`cache-policy.test.ts`, `connect-media.test.ts`, `e2e/cache.spec.ts`), localization (`i18n.test.ts`, `translation-copy.test.ts`, `e2e/native-locale.spec.ts`), and scripts (`scripts.test.ts`).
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

### Publish your own documentation

Enable **Settings → Pages → Source: GitHub Actions** in your repository. Private repositories require a plan that supports Pages, such as GitHub Pro for a personal repository. The rendered documentation is public even when the source repository is private.

For a custom domain, first reserve it in Pages settings, then add a DNS-only CNAME from your documentation subdomain to `<your-login>.github.io`. Wait for GitHub's certificate and enable HTTPS. Set the repository variable `DOCS_SITE_URL` to your documentation origin. Update the source/edit links in `docs-site/astro.config.mjs` for your repository. No Cloudflare deployment token is needed for GitHub Pages.

A successful push to `main` builds and publishes the documentation after all checks pass. A manual dispatch checks code but does not publish. To approve a PR, the repository owner opens **Actions → Quality → Run workflow**, selects `main`, and supplies the PR number and its exact full head SHA. Personal forks default to the repository owner. Organization repositories must set `PR_CI_APPROVER` to a human maintainer login. A new PR commit requires another approval.

`docs:build` checks rendered internal links, assets, CSS references, and heading anchors locally. External links are not fetched. Source-code references are checked against repository files by `tests/documentation.test.ts`.

Before approving PR code execution, review its dependency manifests and lockfiles, scripts, and workflow changes at the exact approved SHA. Approved tests run PR-supplied install/build scripts; approval is permission to execute that code on an isolated runner. No production secrets are provided. Failed browser runs may upload test artifacts.

New Markdown pages must also be added to the explicit sidebar in `docs-site/astro.config.mjs`. The documentation supports a root origin/custom subdomain, not a GitHub project subpath.
