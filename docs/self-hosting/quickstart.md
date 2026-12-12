---
title: Deploy your own version
description: Step-by-step guide to deploying your own Daymerit instance on Cloudflare Workers and D1 without colliding with upstream resources.
---

:::caution[Use your own resources]
The committed deployment configuration points to the upstream installation. Create your own resources and replace every upstream identifier before deploying.
:::

Want to try the app first? [Run the isolated local demo](local-development.md) without credentials or external services.

## Prerequisites

- **Node.js 22.16 or newer** for building, testing, and deploying the application (`engines.node` in [package.json](https://github.com/werreour/daymerit/blob/main/package.json)).
- **Git LFS** (`git-lfs`) so cloning fetches the `/connect` walkthrough videos under `public/connect-media/*.mp4` instead of LFS pointer files. Because Husky manages hooks via `core.hooksPath=.husky/_`, initialize Git LFS with `git lfs install --skip-repo` rather than plain `git lfs install` (which stops with `Hook already exists: pre-push`). If a checkout still contains pointer files, run `git lfs pull` to recover.
- **Cloudflare account** with Workers, D1, and a **custom domain** on a Cloudflare DNS zone. Both `workers_dev` and `preview_urls` must remain disabled.
- **Telegram bot token and username** from BotFather (for your own dedicated bot).
- **xAI API key** for the Telegram scoring bot.
- **Resend account** (recommended) with a verified sending subdomain, or a configured Cloudflare Email Service sender.

Even if you plan to use email sign-in only at runtime, the bundled deployment helper ([scripts/release/deploy.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/deploy.ts)) and full preflight check ([scripts/release/preflight.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/preflight.ts)) require `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `XAI_API_KEY`, and `PASSWORD_PEPPER` (at least 32 random characters).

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
npx wrangler d1 create my-daymerit-db
```

## 3. Replace Upstream Configuration

### Update `wrangler.jsonc`

Edit [wrangler.jsonc](https://github.com/werreour/daymerit/blob/main/wrangler.jsonc) with your own Worker name, D1 database name and UUID, custom domain hostname, and email configuration:

- Replace `name`, `d1_databases[0].database_name`, `d1_databases[0].database_id`, `routes[0].pattern` and all producer, consumer and dead-letter queue names.
- **Keep** `d1_databases[0].binding` as `"DB"`, `assets.binding` as `"ASSETS"`, `assets.run_worker_first` as the exact six paths `["/api/*", "/webhook", "/mcp", "/shortcuts/message", "/oauth/*", "/.well-known/*"]`, `workers_dev: false`, `preview_urls: false`, and all three `ratelimits` bindings (`RL_BURST_20M`, `RL_BURST_60M`, `RL_BURST_120M`) with their namespace IDs (`2001`, `2002`, `2003`) and limits.
- For a **Resend-only** deployment, remove the optional `send_email` (`EMAIL`) block so it does not reference the upstream sender address.

The following fragment illustrates the fields to edit. Keep the queue, logging and cron configuration in your copy.

```jsonc
{
  "name": "my-daymerit-worker",
  "main": "src/server/worker.ts",
  "compatibility_date": "2026-12-05",
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "run_worker_first": [
      "/api/*",
      "/webhook",
      "/mcp",
      "/shortcuts/message",
      "/oauth/*",
      "/.well-known/*",
    ],
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "my-daymerit-db",
      "database_id": "00000000-0000-0000-0000-000000000000",
      "migrations_dir": "migrations",
    },
  ],
  "routes": [{ "pattern": "calendar.example.com", "custom_domain": true }],
  "workers_dev": false,
  "preview_urls": false,
  "ratelimits": [
    { "name": "RL_BURST_20M", "namespace_id": "2001", "simple": { "limit": 20, "period": 60 } },
    { "name": "RL_BURST_60M", "namespace_id": "2002", "simple": { "limit": 60, "period": 60 } },
    { "name": "RL_BURST_120M", "namespace_id": "2003", "simple": { "limit": 120, "period": 60 } },
  ],
}
```

### Update `src/shared/config.ts`

Update `DEFAULT_PUBLIC_URL` and `SOURCE_URL` in [src/shared/config.ts](https://github.com/werreour/daymerit/blob/main/src/shared/config.ts):

```ts
export const BRAND = 'Daymerit';
export const ACCOUNT_PRECONDITION_HEADER = 'If-Daymerit-Account';
export const DEFAULT_PUBLIC_URL = 'https://calendar.example.com';
export const SOURCE_URL = 'https://github.com/your-org/your-fork';
```

Changing `DEFAULT_PUBLIC_URL` is mandatory: `npm run check:config` (part of `npm run quality`) validates that `wrangler.jsonc` declares a `custom_domain: true` route matching the hostname of `DEFAULT_PUBLIC_URL` ([scripts/release/worker-config.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/worker-config.ts)). `SOURCE_URL` drives the GitHub source links in the web app headers (Sign-in, Calendar, `/connect`, and `/landing`); also update the static inline GitHub header links in [public/terms.html](https://github.com/werreour/daymerit/blob/main/public/terms.html) and [public/privacy.html](https://github.com/werreour/daymerit/blob/main/public/privacy.html).

### Update Operator and Support References

If you operate a public or shared instance under your own domain, replace upstream operator contact details (`help@daymerit.io`) and notice copy in:

- [public/terms.html](https://github.com/werreour/daymerit/blob/main/public/terms.html) and [public/privacy.html](https://github.com/werreour/daymerit/blob/main/public/privacy.html) (operator contact details, notices, and inline GitHub header links)
- [src/client/settings/SettingsDialog.tsx](https://github.com/werreour/daymerit/blob/main/src/client/settings/SettingsDialog.tsx) and [src/client/settings/data-export.ts](https://github.com/werreour/daymerit/blob/main/src/client/settings/data-export.ts)
- The export-limit error string in all ten locale files under [src/client/i18n/locales/](https://github.com/werreour/daymerit/tree/main/src/client/i18n/locales)
- Affected test assertions when you change notices or defaults, such as [tests/e2e/legal.spec.ts](https://github.com/werreour/daymerit/blob/main/tests/e2e/legal.spec.ts) and [tests/mail.test.ts](https://github.com/werreour/daymerit/blob/main/tests/mail.test.ts)

Public-origin and source URL assertions in `tests/webhook.test.ts` and `tests/e2e/app.spec.ts` derive from shared configuration. If changing support/sender wording, also review `tests/e2e/legal.spec.ts`, `tests/mail.test.ts`, and `tests/documentation.test.ts`.

## 4. Provision queues and configure secrets

Create the queues named in the Worker configuration before deploying, including the two dead-letter queues. Choose a unique prefix for your installation, retaining the `-scoring` and `-mail` suffixes and appending `-dead` to each dead-letter destination. Keep the queue, observability and Cron Trigger blocks from the checked-in file. A preview installation needs its own resources. See [application releases](../contributing/testing-and-ci.md#application-releases).

For example, with `my-daymerit` as the prefix, create the following queues once in the selected Cloudflare account. Use `my-daymerit-preview` as the prefix for the separate preview queues.

```bash
npx wrangler queues create my-daymerit-scoring-dead
npx wrangler queues create my-daymerit-mail-dead
npx wrangler queues create my-daymerit-scoring
npx wrangler queues create my-daymerit-mail
```

Supply the [release settings](configuration.md) from a secret manager or GitHub environment. Use a high-entropy `PASSWORD_PEPPER` of at least 32 characters and back it up separately. Rotating it invalidates existing email password verifiers. Supply a separate `TELEGRAM_WEBHOOK_SECRET` of 32–256 random base64url characters. The helper reads environment variables and never writes missing credentials to disk. The example file lists setting names.

## 5. Verify and release

Prefer the manual GitHub **Deploy** workflow. For an emergency or self-hosted release, use a trusted checkout, install dependencies and Chromium, and supply environment variables explicitly. Use a clean checkout without local deployment secrets.

```bash
npm run preflight
npm run release:dry-run
```

The dry run performs all checks, packages the Worker and browser assets and verifies Wrangler can upload the package without bundling it again. It performs no remote changes. Supply synthetic values for local checks. See [Email Delivery](email-delivery.md) for sender and transport setup.

Before production migrations or credential changes, complete [Backups and Upgrades](../operations/backups-and-upgrades.md), including any required write pause. For a new empty database, verify its identity first. Set `BACKUP_READY=true` only after satisfying the prerequisites.

```bash
BACKUP_READY=true npm run deploy
```

The local release repeats the checked build, verifies Telegram and D1, applies remote migrations and deploys that run's checked package and runtime secrets. It probes the public build ID and webhook authentication before registering Telegram with one connection. It never takes backups or pauses writes. A later failure can leave earlier stages applied. Verify remote state before retrying. For production DNS delays after a successful deployment, check the deployed version manually and finish webhook registration with `npm run webhook:setup`.

Documentation publishing uses its own [GitHub Pages workflow](../contributing/testing-and-ci.md#publish-your-own-documentation).
