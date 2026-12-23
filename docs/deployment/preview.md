---
title: Set up and release preview
description: Provision a disposable Cloudflare installation, restrict who can use it and understand what each deployment clears.
---

Use preview when you need to test a trusted branch with live Telegram, email or AI. For a walkthrough without external traffic, [run the isolated local demo](../self-hosting/local-development.md).

:::caution[Preview app activation clears application data]
Both `app` and `all` clear preview application data on activation, even for the same commit. A `site` or `stats` release leaves the app and database alone. Use only synthetic fixtures. Never seed preview with real user data.
:::

## Reset data without deploying

Open **Actions → Reset preview → Run workflow** on `main`. Check **Clear preview accounts, browser sessions and other D1 application data**, then start the run. Only the repository owner can start it. Use a fresh dispatch each time. If the job is skipped, nothing was cleared. The preview environment can list this job under the dispatch commit on `main`. Check the last successful app release for the running version. The job shares the preview Deploy concurrency group. Wait for any pending deploy to finish first, since GitHub can replace a pending run in the same group.

The [workflow](https://github.com/werreour/daymerit/blob/main/.github/workflows/reset-preview.yml) uses the preview environment’s Cloudflare credentials. It verifies the D1 identity, the deployed Worker binding and the active generation before clearing [application data](#what-a-reset-does). It preserves the schema, migration history and current generation. It runs no build, release, migration or webhook update. Sign up again to use the app and dashboard.

The reset leaves Discord Gateway state outside D1 in place. Let active requests and bot jobs finish before resetting. In-flight work and incoming webhooks can write new rows. Queued work IDs no longer have the deleted payloads in D1. For a new generation, a Telegram backlog reset or recovery from a generation mismatch, use **Deploy** with `preview` and `app`.

## Provision independent resources

Start with the [installation configuration](../self-hosting/quickstart.md) for your own repository. The [target configuration helper](https://github.com/werreour/daymerit/blob/main/scripts/release/worker-config.ts) derives preview names from the production configuration. The table uses `WORKER_NAME=calendar-app`, `DATABASE_NAME=calendar-db` and `QUEUE_PREFIX=calendar`. If omitted, the last two default to the Worker name.

| Resource              | Production example           | Preview derived from it              |
| --------------------- | ---------------------------- | ------------------------------------ |
| Worker                | `calendar-app`               | `calendar-app-preview`               |
| D1 name               | `calendar-db`                | `calendar-db-preview`                |
| Host                  | `calendar.example.org`       | `preview.calendar.example.org`       |
| Scoring queue         | `calendar-scoring`           | `calendar-preview-scoring`           |
| Mail queue            | `calendar-mail`              | `calendar-preview-mail`              |
| Dead letters          | Append `-dead` to each queue | Append `-dead` to each preview queue |
| Rate-limit namespaces | `2001–2003`                  | `3001–3003`                          |

For the names above, select the intended Cloudflare account and run these once. Change the names to match your installation. Keep the local Wrangler file unchanged. Supply the production D1 UUID in `DATABASE_ID` so the reset can check isolation.

```sh
npx wrangler whoami
npx wrangler d1 create calendar-db-preview --update-config=false
npx wrangler queues create calendar-preview-scoring-dead
npx wrangler queues create calendar-preview-mail-dead
npx wrangler queues create calendar-preview-scoring
npx wrangler queues create calendar-preview-mail
```

- Save the new UUID as the **repository variable** `PREVIEW_DATABASE_ID`. Check the name and UUID against Cloudflare. A database used for another application is unsafe even if it is empty today.
- Check the derived host in your active zone. For `example.org` the host is `preview.example.org`. Confirm it is free of conflicting records and that Cloudflare can serve HTTPS there. The deploy config uses a [Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). The helper leaves `workers.dev` and Workers preview URLs disabled.
- Use a separate bot from BotFather and an independent AI key. Set the production bot's username as the repository variable `PRODUCTION_TELEGRAM_BOT_USERNAME`. Verify the preview bot is free or already points to this installation's `/webhook`.
- Fill in the [preview environment](environments.md). Supply the verified sender and Resend key explicitly.

## Test the dashboard

The dashboard uses `https://stats.preview.<app-host>` by default. Set `PREVIEW_STATS_URL` to a separate HTTPS origin if needed. The dashboard shares the preview app’s D1 database. Preview always records product counters. The optional Cloudflare analytics panel has no live data in preview.

1. Sign in to the preview app with the Telegram tester identified by `TELEGRAM_ADMIN_USER_ID` and accept the terms. Alternatively, link that Telegram identity to a verified preview email account.
2. Open the dashboard and sign in separately with that Telegram identity or the same account’s verified email and password. The dashboard resolves the current linked account after each reset. It ignores production’s `STATS_ACCOUNT_ID`.
3. Add a synthetic calendar entry in the app, refresh the dashboard and check today’s web activity. Sign out on either host and reload both to verify that both sessions have ended.

Use the `stats` scope to update just the dashboard once the app schema is current. This preserves test entries, account links and the active preview generation. After an app reset, repeat step 1.

## Keep preview secrets separate

For a new preview installation, [generate two independent random values](../self-hosting/credentials.md#generate-two-private-values). In **Settings → Environments → preview → Environment secrets**, save one as `PASSWORD_PEPPER` and the other as `TELEGRAM_WEBHOOK_SECRET`. Production uses the same names in its own environment. Give preview its own values, separate from production and local development.

### Local names and release names

If you keep both targets in a private `.env.production`, the [example file](https://github.com/werreour/daymerit/blob/main/.env.production.example) uses the following local names. The right column gives the names to supply to GitHub’s **preview** environment or to a clean local release process.

| Private local name                | Preview release name                           |
| --------------------------------- | ---------------------------------------------- |
| `PREVIEW_PASSWORD_PEPPER`         | `PASSWORD_PEPPER`                              |
| `PREVIEW_TELEGRAM_WEBHOOK_SECRET` | `TELEGRAM_WEBHOOK_SECRET`                      |
| `PREVIEW_CLOUDFLARE_ACCOUNT_ID`   | `CLOUDFLARE_ACCOUNT_ID`                        |
| `PREVIEW_CLOUDFLARE_API_TOKEN`    | `CLOUDFLARE_API_TOKEN`                         |
| `PREVIEW_TELEGRAM_BOT_TOKEN`      | `TELEGRAM_BOT_TOKEN`                           |
| `PREVIEW_TELEGRAM_BOT_USERNAME`   | `TELEGRAM_BOT_USERNAME` (environment variable) |
| `PREVIEW_XAI_API_KEY`             | `XAI_API_KEY`                                  |
| `PREVIEW_EMAIL_FROM`              | `EMAIL_FROM`                                   |
| `PREVIEW_RESEND_API_KEY`          | `RESEND_API_KEY`                               |

Keep the full names of the [four preview settings](../self-hosting/credentials.md#preview-access). In GitHub, `PREVIEW_DATABASE_ID` and `PRODUCTION_TELEGRAM_BOT_USERNAME` are repository variables. `TELEGRAM_ADMIN_USER_ID` and `PREVIEW_ALLOWED_EMAIL_DOMAIN` are preview environment secrets.

For a [local release](local-release.md), set `DEPLOY_TARGET=preview` and supply only the mapped values and the four preview settings. Also supply the [public repository variables](environments.md#repository-variables), including the production `PUBLIC_URL`. The helper derives the preview origin and ignores the production shortcut link. The helper reads the process environment and performs no automatic prefix conversion. Loading the whole mixed file could supply production credentials to preview.

Editing a local file does not update GitHub or the Worker. If preview already exists, use the original values from your password manager. GitHub lists secret names only. Treat newly generated local values as potential replacements. Coordinate any replacement with the next preview release so the Worker and Telegram webhook agree.

## Check the access policy

The public shell can load before a visitor signs in. The server enforces the following identity restrictions for the preview application.

- With `PREVIEW_ALLOWED_EMAIL_DOMAIN=example.org`, `person@EXAMPLE.ORG` matches. `person@team.example.org` and `person@otherexample.org` do not. Registration still requires mailbox verification. The same domain rule applies to login, recovery, linking and email changes.
- `TELEGRAM_ADMIN_USER_ID` identifies the only Telegram user allowed in preview. Use that exact secret name in GitHub, without a preview prefix. It governs Telegram authentication, linking and scoring. The preview bot's own ID and a username are invalid substitutes for the owner's ID.
- Missing restrictions or an inactive generation prevent normal account access. Do not remove the restrictions to investigate a failed deployment.

The [preview policy](https://github.com/werreour/daymerit/blob/main/src/server/core/preview.ts) and [generation check](https://github.com/werreour/daymerit/blob/main/src/server/models/preview.ts) also protect background work.

## Run the release

Open **Actions → Deploy → Run workflow**. Keep the workflow on `main`, enter the application branch, select `preview` and leave `backup_ready` unchecked. Use `all` to publish the app, information site and dashboard in that order. Confirm that the data can be discarded. Follow the [workflow](github-actions.md#follow-the-run) through **publish**.

With `all`, the information site publishes after the app has activated. If the site upload fails, the preview app may already be running with an empty database. After confirming the app build and generation, retry with `site`. Check its landing, Terms and Privacy pages directly. Then run `stats` because the failed site upload stopped the dashboard release. If only the dashboard failed, retry just `stats`. Use the same reviewed commit. When Discord is enabled, [register commands separately](#messenger-apps) after either recovery. Standalone releases skip app activation and command registration.

## What a reset does

These steps describe app activation through Deploy. The data-only workflow checks the existing installation and clears the same application rows without rotating the generation.

1. The publisher applies migrations, uploads the Worker with a fresh generation UUID, checks the build ID and registers the preview webhook. Preview registration drops pending Telegram updates.
2. Before clearing data, the publisher checks the target configuration, remote D1 identity, deployed Worker database binding and new generation. It checks the table names and required schema markers.
3. The [reset](https://github.com/werreour/daymerit/blob/main/scripts/release/publish.ts) deletes application rows, including accounts, activities, approvals, OAuth grants, tokens, bot history, mail jobs, receipts and quotas. It preserves schema, migration bookkeeping and internal platform tables. Never share this D1 with another application.
4. The reset stores the active generation in `preview_release` and checks it. Old queue messages carry a different generation and cannot restore old work. Queue resources, environment settings and the production installation remain in place.

## Verify the isolation

- For an app release, open the exact URL from the successful run. Match `/version.json` to its build ID. Confirm an earlier browser session can no longer load its previous account.
- Use your permitted test mailbox or Telegram account. A fresh calendar should contain no earlier activities. Confirm you can see the first-day guide before adding connections or activities.
- For an intentional live integration test, use disposable data and check that links return to the preview hostname. Email and scoring can incur charges.
- Check that both queue consumers belong to the preview Worker and have their own dead-letter queues. Expect recovery and cleanup every five minutes, with another history pass at 03:00 UTC.

If the public page loads but the API reports `Preview is unavailable.`, follow [preview activation recovery](recovery.md#preview-did-not-activate). A public build ID alone does not confirm activation.

## Messenger apps

Use a separate Discord application and WhatsApp test sender for each environment. Set the following GitHub environment secrets independently. Leave an entire group unset to disable it.

- Discord uses `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` and `DISCORD_BOT_TOKEN`. Preview also requires `DISCORD_ADMIN_USER_ID`, the numeric Discord user ID allowed to sign in and chat. Enable User Install with `applications.commands` and Guild Install. The GitHub Actions **Deploy** workflow registers `/start`, `/merge` and `/unlink` for the configured target app after publication and, for preview, activation. Use OAuth2 with S256 PKCE and no client secret. Check the Public Client setting if Discord rejects that exchange. Set the OAuth2 redirect to the target origin plus `/api/auth/discord/callback`. After deployment set the interactions endpoint to that origin plus `/webhook/discord`.
- WhatsApp uses `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_PHONE_NUMBER`. Use at least 32 random characters for `WHATSAPP_VERIFY_TOKEN`. Enter `WHATSAPP_PHONE_NUMBER` as 7–15 digits without a plus or spaces. Preview requires `WHATSAPP_ADMIN_PHONE`, the primary tester's international number in digits only. To keep this tester and add up to four others, set the preview environment secret `WHATSAPP_EXTRA_PHONES` to comma-separated international numbers in digits only. Verify each recipient in the matching Meta test app. Deploy the preview app to apply changes to the list. This resets preview data. The release combines both settings into the Worker's `WHATSAPP_ADMIN_PHONE` binding. The webhook and queued jobs both check the sender's phone against the list. Deploying a single-tester build restores the primary number alone from the preview secret. Older Workers disable preview WhatsApp if they receive a list. Duplicate numbers count toward the five slots. Configure the target origin plus `/webhook/whatsapp` in Meta and subscribe to messages after deployment. Keep each app, test account and sender isolated.

For a local preview deployment or a manual retry, supply the matching app’s `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` through the process environment. Run `node --import tsx scripts/dev/discord-commands.ts` from the repository root. This updates the three private commands without redeploying or resetting data. Reserve `npm run discord:commands` and its `.env` file for the [local test app](../self-hosting/local-development.md#local-discord-bot).

Only the configured Discord tester can use the preview Discord bot. Other Discord users may receive a private prompt to open a direct chat, but their requests do not reach the scoring assistant. Activating the preview app clears the calendar and account links. Reconnect in the new preview before testing.
