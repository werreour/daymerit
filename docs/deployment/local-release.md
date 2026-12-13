---
title: Local release and dry run
description: Rehearse packaging without changing Cloudflare, or use a trusted checkout for an emergency deployment.
---

[GitHub Actions](github-actions.md) is the routine release path. Use this page for an isolated rehearsal or when an operator must publish from a trusted checkout. To explore the UI without deploying anything, use [local development](../self-hosting/local-development.md).

## Prepare the checkout

Use a clean checkout of the exact reviewed commit. Local packaging reads the working tree and labels it with the Git SHA. Review untracked files too. Install Git LFS, Node.js and the project dependencies as described in the [quickstart](../self-hosting/quickstart.md).

```sh
git status --short
git rev-parse HEAD
git lfs pull
npm ci
npx playwright install chromium
npm run check:config
```

Supply [release settings](environments.md) as process environment variables using a trusted secret manager. The release helper does not import private env files. Use the same key names as GitHub, including `TELEGRAM_BOT_USERNAME`. Keep real credentials out of build directories, shell history and tracked files.

If you store preview values alongside production credentials, use the [preview name mapping](preview.md#local-names-and-release-names) to select only the intended values before running preflight.

## Rehearse without publishing

Use synthetic runtime settings in an isolated checkout. This example supplies disposable settings in a subshell. It generates a synthetic `PREVIEW_DATABASE_ID` and assigns distinct bot names. No Cloudflare account or provider tokens are needed.

```sh
(
  unset EMAIL_PREVIEW RELEASE_SHA DATABASE_NAME QUEUE_PREFIX APPLE_SHORTCUT_URL PREVIEW_APPLE_SHORTCUT_URL DOCS_SITE_URL
  export WORKER_NAME=calendar PUBLIC_URL=https://calendar.example.test
  export SUPPORT_EMAIL=help@example.test DATABASE_ID="$(node -p 'crypto.randomUUID()')"
  export DEPLOY_TARGET=preview
  export PREVIEW_DATABASE_ID="$(node -p 'crypto.randomUUID()')"
  export TELEGRAM_BOT_USERNAME=DemoPreviewBot PRODUCTION_TELEGRAM_BOT_USERNAME=DemoBot
  export TELEGRAM_ADMIN_USER_ID=101 PREVIEW_ALLOWED_EMAIL_DOMAIN=example.test
  export EMAIL_FROM=demo@example.test RESEND_API_KEY=demo-mail
  export TELEGRAM_BOT_TOKEN=demo-bot XAI_API_KEY=demo-ai
  export TELEGRAM_WEBHOOK_SECRET="$(node -p 'crypto.randomUUID()')"
  export PASSWORD_PEPPER="$(node -p 'crypto.randomUUID()')"
  npm run preflight && npm run release:dry-run
)
```

- `check:config` checks the tracked local template and shared binding rules without release settings.
- `preflight` validates the selected configuration and runtime values. It cannot confirm provider access or the remote database.
- `release:dry-run` runs the release checks, builds the browser assets and Worker, runs browser tests and the publication scan, packages the files and verifies the package with Wrangler's dry run. It does not apply migrations, register a webhook, reset preview or publish a Worker.

For a production rehearsal, change the export to `DEPLOY_TARGET=production` in the same example. The local default is production. Never rely on an inherited target.

## Publish from a trusted machine

A live release requires real target credentials, including `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Check the target against [preview](preview.md) or [production](production.md) and make sure no GitHub release is running. Local commands operate outside GitHub's concurrency and deployment history. The next Deploy summary will still compare against the last release recorded by GitHub. Include the local release in your own comparison.

**Preview** clears application data after verification.

```sh
DEPLOY_TARGET=preview npm run deploy
```

**Production** with pending migrations requires a verified empty installation or completed [backup and upgrade preparations](../operations/backups-and-upgrades.md). Only then confirm readiness.

```sh
DEPLOY_TARGET=production BACKUP_READY=true npm run deploy
```

The live command builds and tests a new package. It does not reuse an earlier dry-run package. Verify the deployed build, database and webhook, and record the result for the next operator. If a phase fails, [inspect it before retrying](recovery.md).

## Finish production webhook registration

If DNS delayed verification after a production upload, first confirm the intended build is live and D1 is compatible. With the verified production bot and runtime settings, `DEPLOY_TARGET=production npm run webhook:setup` checks and registers the webhook. This command changes Telegram settings. It cannot apply migrations, deploy a build, initialize preview or update GitHub's deployment record.
