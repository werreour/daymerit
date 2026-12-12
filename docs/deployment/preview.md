---
title: Set up and release preview
description: Provision a disposable Cloudflare installation, restrict who can use it and understand what each deployment clears.
---

Use preview when you need to test a trusted branch with live Telegram, email or AI. For a walkthrough without external traffic, [run the isolated local demo](../self-hosting/local-development.md).

:::caution[Every successful preview release starts empty]
Releasing even the same commit again clears application data in the preview database. Keep real accounts, backups and any data you want to retain elsewhere.
:::

## Provision independent resources

Start with the [installation configuration](../self-hosting/quickstart.md) for your own repository. The [target configuration helper](https://github.com/werreour/daymerit/blob/main/scripts/release/worker-config.ts) derives preview names from the production configuration. The Worker and database each use their own base name.

| Resource              | Production example           | Preview derived from it              |
| --------------------- | ---------------------------- | ------------------------------------ |
| Worker                | `calendar-app`               | `calendar-app-preview`               |
| D1 name               | `calendar-db`                | `calendar-db-preview`                |
| Host                  | `calendar.example.org`       | `preview.calendar.example.org`       |
| Scoring queue         | `calendar-scoring`           | `calendar-preview-scoring`           |
| Mail queue            | `calendar-mail`              | `calendar-preview-mail`              |
| Dead letters          | Append `-dead` to each queue | Append `-dead` to each preview queue |
| Rate-limit namespaces | `2001–2003`                  | `3001–3003`                          |

For the names above, select the intended Cloudflare account and run these once. Change the names to match your installation. Keep the production database binding in `wrangler.jsonc` unchanged.

```sh
npx wrangler whoami
npx wrangler d1 create calendar-db-preview
npx wrangler queues create calendar-preview-scoring-dead
npx wrangler queues create calendar-preview-mail-dead
npx wrangler queues create calendar-preview-scoring
npx wrangler queues create calendar-preview-mail
```

- Save the new UUID as the **repository variable** `PREVIEW_DATABASE_ID`. Check the name and UUID against Cloudflare. A database used for another application is unsafe even if it is empty today.
- Check the derived host in your active zone. For `example.org` the host is `preview.example.org`. Confirm it is free of conflicting records and that Cloudflare can serve HTTPS there. The deploy config uses a [Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). The helper leaves `workers.dev` and Workers preview URLs disabled.
- Use a separate bot from BotFather and an independent AI key. Set the production bot's username as the repository variable `PRODUCTION_TELEGRAM_BOT_USERNAME`. Verify the preview bot is free or already points to this installation's `/webhook`.
- Fill in the [preview environment](environments.md). Preview removes the production Cloudflare email binding. Supply the verified sender and Resend key explicitly.

## Check the access policy

The public shell can load before a visitor signs in. The server enforces the following identity restrictions for the preview application.

- With `PREVIEW_ALLOWED_EMAIL_DOMAIN=example.org`, `person@EXAMPLE.ORG` matches. `person@team.example.org` and `person@otherexample.org` do not. Registration still requires mailbox verification. The same domain rule applies to login, recovery, linking and email changes.
- `PREVIEW_TELEGRAM_USER_ID` identifies the one allowed person. It governs Telegram authentication, linking and scoring. The preview bot's own ID and a username are invalid substitutes for the owner's ID.
- Missing restrictions or an inactive generation prevent normal account access. Do not remove the restrictions to investigate a failed deployment.

The [preview policy](https://github.com/werreour/daymerit/blob/main/src/server/core/preview.ts) and [generation check](https://github.com/werreour/daymerit/blob/main/src/server/models/preview.ts) also protect background work.

## Run the release

Open **Actions → Deploy → Run workflow**. Keep the workflow on `main`, enter the application branch, select `preview` and leave `backup_ready` unchecked. Confirm that the data can be discarded. Follow the [three jobs](github-actions.md#follow-the-run) through **publish**.

## What a reset does

1. The publisher applies migrations, uploads the Worker with a fresh generation UUID, checks the build ID and registers the preview webhook. Preview registration drops pending Telegram updates.
2. Before clearing data, the publisher checks the target configuration, remote D1 identity, deployed Worker database binding and new generation. It checks the table names and required schema markers.
3. The [reset](https://github.com/werreour/daymerit/blob/main/scripts/release/publish.ts) deletes application rows, including accounts, activities, approvals, OAuth grants, tokens, bot history, mail jobs, receipts and quotas. It preserves schema, migration bookkeeping and internal platform tables. Never share this D1 with another application.
4. The reset stores the active generation in `preview_release` and checks it. Old queue messages carry a different generation and cannot restore old work. Queue resources, environment settings and the production installation remain in place.

## Verify the isolation

- Open the exact URL from the successful run. Match `/version.json` to its build ID. Confirm an earlier browser session can no longer load its previous account.
- Use your permitted test mailbox or Telegram account. A fresh calendar should contain no earlier activities. Confirm you can see the first-day guide before adding connections or activities.
- For an intentional live integration test, use disposable data and check that links return to the preview hostname. Email and scoring can incur charges.
- Check that both queue consumers belong to the preview Worker and have their own dead-letter queues. Expect recovery every five minutes and retention cleanup at 03:00 UTC.

If the public page loads but the API reports `Preview is unavailable.`, follow [preview activation recovery](recovery.md#preview-did-not-activate). A public build ID alone does not confirm activation.
