---
title: First installation on Cloudflare
description: Step-by-step guide to deploying your own Daymerit instance on Cloudflare Workers and D1 without colliding with upstream resources.
---

:::caution[Use your own resources]
The tracked Wrangler file is for local development. Create your own resources and enter their identifiers in GitHub before running Deploy.
:::

This guide covers a new installation. Already configured the repository? Go straight to [Deploy with GitHub Actions](../deployment/github-actions.md) or the [production upgrade checklist](../deployment/production.md).

For a walkthrough without credentials or external services, [run the isolated local demo](local-development.md). A deployed [preview](../deployment/preview.md) uses real services. Activating `app` or `all` clears preview application data. Standalone `site` and `stats` releases preserve it.

## Prerequisites

Follow [Get tokens and keys](credentials.md) to obtain the provider credentials below, generate the two private values and find the IDs for preview.

- A GitHub repository you own with Actions enabled and the bundled workflows on `main`. Check [environment support and owner restrictions](../deployment/github-actions.md#before-you-start) before setting up credentials.
- **Node.js 22.16 or newer** for building, testing, and deploying the application (`engines.node` in [package.json](https://github.com/werreour/daymerit/blob/main/package.json)).
- **Git LFS** (`git-lfs`) so cloning fetches the in-app connection walkthrough videos under `public/connect-media/*.mp4` instead of LFS pointer files. Because Husky manages hooks via `core.hooksPath=.husky/_`, initialize Git LFS with `git lfs install --skip-repo` rather than plain `git lfs install` (which stops with `Hook already exists: pre-push`). If a checkout still contains pointer files, run `git lfs pull` to recover.
- **Cloudflare account** with Workers, D1, and a **custom domain** on a Cloudflare DNS zone. Both `workers_dev` and `preview_urls` must remain disabled.
- **Telegram bot token and username** from BotFather (for your own dedicated bot).
- **xAI API key** for the messenger bots and Apple Shortcuts.
- **Resend account** with a verified sending domain.

Even if you plan to use email sign-in only at runtime, the bundled deployment helper ([scripts/release/deploy.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/deploy.ts)) and full preflight check ([scripts/release/preflight.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/preflight.ts)) require `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `XAI_API_KEY`, and `PASSWORD_PEPPER` (at least 32 random characters).

## 1. Install Dependencies

Fork [the repository](https://github.com/werreour/daymerit) into your account, initialize Git LFS if you have not already, then clone your fork:

```bash
git lfs install --skip-repo
git clone https://github.com/YOUR-LOGIN/daymerit.git
cd daymerit
git lfs pull # only needed if cloned before Git LFS was installed
npm ci
npx playwright install chromium
```

When pushing commits that add or update LFS-tracked videos, let the Husky `pre-push` hook run; bypassing it with `HUSKY=0` or `git push --no-verify` also skips `git lfs pre-push` object uploads. Upstream CI (`lfs: true`) cannot fetch new LFS objects from fork PRs unless those objects are pushed to the upstream LFS store.

## 2. Create Your D1 Database

The deployment helper applies migrations, but it **never creates the D1 database** for you. Create one in your Cloudflare account and record the returned UUID:

```bash
npx wrangler login
npx wrangler d1 create my-daymerit-db --update-config=false
```

## 3. Configure the installation in GitHub

Enable Actions in your fork and set the [repository variables](../deployment/environments.md#repository-variables). For the database above and the queues below, the required values are:

```dotenv
WORKER_NAME=my-daymerit
DATABASE_NAME=my-daymerit-db
DATABASE_ID=<UUID returned by Wrangler>
PUBLIC_URL=https://calendar.example.com
SUPPORT_EMAIL=help@example.com
```

Use a domain in your Cloudflare zone and a mailbox you monitor. If your D1 name matches your Worker, omit `DATABASE_NAME`. The app uses the published Daymerit docs unless you set `DOCS_SITE_URL`. To offer one-click Siri installation, publish your own token-free template and set `APPLE_SHORTCUT_URL`. Otherwise the app explains manual setup.

Keep the local Wrangler bindings and tests unchanged. Deploy generates the Worker settings from your installation variables. The app, public site and dashboard need distinct hostnames. By default the public site uses `info.` and the dashboard uses `stats.` before the app hostname. Configure `INFO_URL`, `PREVIEW_INFO_URL`, `STATS_URL` and `PREVIEW_STATS_URL` for custom hostnames.

Before release, review the [Terms](https://github.com/werreour/daymerit/blob/main/src/site/terms.html) and [Privacy notice](https://github.com/werreour/daymerit/blob/main/src/site/privacy.html). You can leave the application code unchanged and still edit these English pages. For example, explain restricted registration if only invited users can join. Check references to Daymerit, Fastmail, other processors, retention and support against your actual setup.

## 4. Provision queues and configure secrets

Use `WORKER_NAME` as the queue prefix unless you set a different `QUEUE_PREFIX` repository variable. Create queues with the suffixes `-scoring` and `-mail`, plus a `-dead` destination for each. The `daymerit-local-*` names in the tracked file are local placeholders. A preview installation needs its own resources. See [preview provisioning](../deployment/preview.md#provision-independent-resources).

For example, with `my-daymerit` as the prefix, create the following queues once in the selected Cloudflare account. Use `my-daymerit-preview` as the prefix for the separate preview queues.

```bash
npx wrangler queues create my-daymerit-scoring-dead
npx wrangler queues create my-daymerit-mail-dead
npx wrangler queues create my-daymerit-scoring
npx wrangler queues create my-daymerit-mail
```

### Configure GitHub

Create the [GitHub environments and secrets](../deployment/environments.md) for your targets. For a new installation, [generate the password pepper and webhook secret](credentials.md#generate-two-private-values) separately. Keep the existing pepper on upgrades.

Check the [sender and provider configuration](email-delivery.md). For preview, provision a separate bot and database and set the two access restrictions. Store service credentials under the environment's secret names. Avoid committing local env files.

## 5. Verify and release

1. Check that your fork is up to date. Deploy runs application tests and the publication scan. No installation-specific commit is needed. The separate **Publish documentation** job also runs on pushes to `main`. On a new fork it can fail until you [configure GitHub Pages](../deployment/github-pages.md#configure-a-fork). This job is independent of the application release.
2. Check the [settings inventory](../deployment/environments.md#check-the-inventory) for the target. For a first production release, verify the new D1 is empty and belongs to you. For an existing installation, complete [D1 recovery and compatibility checks](../operations/backups-and-upgrades.md).
3. Open **Actions → Deploy → Run workflow**. Keep the workflow source on `main`. Enter the trusted branch to release. Use `main` for the first release of a new fork.
4. Choose **preview** for the [disposable environment](../deployment/preview.md) or **production** for the [live installation](../deployment/production.md). Confirm `backup_ready` for pending production migrations, including initial schema creation, after checking the target and prerequisites.
5. Start the run. There is no further approval. Check the pinned commit, package checks and publication outcome in the [run summary](../deployment/github-actions.md#follow-the-run).

## 6. Check the installation

Match the target's `/version.json` build ID to the summary. Check the expected sign-in options and verify the database, queue consumers and bot belong to the intended destination. Restrict [live checks](../deployment/production.md#verify-the-live-service) to public endpoints, configuration and metadata. Test account flows in isolation with synthetic fixtures. A failed release may have applied migrations. See [release recovery](../deployment/recovery.md) before trying again.

For an isolated rehearsal, see [Local dry run](../deployment/local-release.md). For this documentation site, see [GitHub Pages](../deployment/github-pages.md).
