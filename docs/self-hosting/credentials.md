---
title: Get tokens and keys
description: Find the Cloudflare account and database IDs, create provider keys, generate two private values and configure access to preview.
---

For the [local demo](local-development.md), you can skip this page. For a live installation, choose `production` or `preview` and open **Settings → Environments → your target** in GitHub. [Create the environment](../deployment/environments.md#create-the-environments) first if needed.

Save each value under **Environment secrets** unless a step says **variable** or names a configuration file. Use the same setting names in both environments with separate credentials. Keep a protected copy in a password manager. Never paste secrets into a coding assistant, commit them or put them in workflow inputs.

## Cloudflare account and deployment token

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com/) and select the account that owns the Worker and D1. Press **⌘K** or **Ctrl+K**, search for **Copy account ID** and save the result as `CLOUDFLARE_ACCOUNT_ID`. This is the [32-character account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/). The zone and database have their own IDs.
2. Open [API Tokens](https://dash.cloudflare.com/profile/api-tokens). Select **Create Token** and start a **Custom token**. Give it a name that identifies the installation and environment.
3. Add the account and zone permissions in the [Daymerit permissions table](../deployment/environments.md#cloudflare-permissions). Under resources, select the target account and the zone containing your hostname. Check the summary before creating the token.
4. Save the token value as `CLOUDFLARE_API_TOKEN` immediately. [Cloudflare shows it once](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/). The deployment job uses it to publish the Worker and manage D1. A local Wrangler login does not authenticate GitHub Actions.

For a **new database**, follow [Create your D1 database](quickstart.md#2-create-your-d1-database). For an existing one, run `npx wrangler whoami` and `npx wrangler d1 list` after signing in, then match the name and UUID. Under [repository variables](../deployment/environments.md#repository-variables), store the production UUID as `DATABASE_ID` and set `DATABASE_NAME` if it differs from `WORKER_NAME`. Store the separate preview UUID as `PREVIEW_DATABASE_ID` in the same place.

## Product statistics (optional)

Sign in to the app and copy the top-level `id` from `/api/profile` into the production secret `STATS_ACCOUNT_ID`. For Worker and D1 metrics, create a separate Account Analytics Read token scoped to the installation's Cloudflare account. Save it as `CF_ANALYTICS_API_TOKEN` in production. See [product statistics and referrals](configuration.md#product-statistics-and-referrals).

## Telegram bot

1. Open the official [@BotFather](https://t.me/BotFather) in Telegram, send `/newbot` and follow the [bot creation steps](https://core.telegram.org/bots/tutorial). Choose a display name and a unique bot username.
2. Save the API token from BotFather as `TELEGRAM_BOT_TOKEN`.
3. Under **Environment variables**, set `TELEGRAM_BOT_USERNAME` to that bot’s username, for example `MyCalendarBot`. Use the handle without the leading `@`. The display name and your personal username will fail the bot identity check.

Deploy registers the webhook for you. Use a separate bot for each target because a bot can have only one active webhook. The webhook secret comes from the next step.

## Generate two private values

For a **new installation**, use a password manager to generate two independent random strings of 64 hexadecimal characters each. Alternatively, run this command **twice** in a private local terminal. Each run displays one new value. Avoid recorded terminals, CI logs and shared screens.

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

- Save the first value as `TELEGRAM_WEBHOOK_SECRET`. Daymerit accepts 32–256 letters, digits, underscores or hyphens. The release helper supplies this value to Telegram and the Worker.
- Save the second value as `PASSWORD_PEPPER` and back it up separately. Daymerit requires at least 32 characters. **Preserve the original pepper on upgrades and restores.** A replacement breaks verification of existing email passwords.

## xAI

Open [API keys in the Grok dashboard](https://grok.com/dashboard/api-keys), select the team for this deployment and [create an API key](https://docs.x.ai/developers/quickstart). Save it as `XAI_API_KEY`. Enable **Chat** and **Voice**. Allow both [configured models](configuration.md#environment-variables-and-secrets) for chat and routing. Leave `XAI_MODEL` and `XAI_ROUTER_MODEL` unset to use the defaults.

The release helper requires the bot and xAI settings even for an installation that plans to use only email and MCP. Messenger scoring, voice transcription and Apple Shortcuts can incur API charges. The [voice permission check](../deployment/environments.md#voice-recognition) uses the same key as the app.

If text works but every recording fails, check **Voice** on the key for that environment. Speech recognition uses `grok-voice-transcribe-2.0`. When the provider returns HTTP 401, 402, 403 or 404, Daymerit asks users to type or try later. Unreadable audio and recordings outside the [audio limits](../reference/limits.md) prompt users to send a short voice note or type their message.

## Email sender and key

Set `EMAIL_FROM` to an address on your verified sending domain, for example `Calendar <noreply@mail.example.org>`. Both production and preview require their own sender setting.

**Resend** is required for both targets. Add your sending domain in [Domains](https://resend.com/domains), publish the supplied DNS records and wait for verification. In [API Keys](https://resend.com/api-keys), select **Create API Key**, choose **Sending access** and restrict it to that domain. Save the key as `RESEND_API_KEY`. A separate preview key can use the same verified sending domain. See [Resend key permissions](https://resend.com/docs/dashboard/api-keys/introduction).

Follow [Email delivery](email-delivery.md) to verify the sender after deployment.

## Preview access

[Provision the preview resources](../deployment/preview.md#provision-independent-resources) and [set a separate preview pepper and webhook secret](../deployment/preview.md#keep-preview-secrets-separate) before setting these four values. Activating `app` or `all` clears preview application data. Standalone `site` and `stats` releases preserve it.

| Setting                            | Where to save it           | Where to get it                                                                                                  |
| ---------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `PREVIEW_DATABASE_ID`              | Repository variable        | Copy the UUID of the dedicated preview D1 from Wrangler.                                                         |
| `PRODUCTION_TELEGRAM_BOT_USERNAME` | Repository variable        | Copy the production bot username from BotFather so Deploy can detect accidental reuse.                           |
| `TELEGRAM_ADMIN_USER_ID`           | Preview environment secret | Use your numeric Telegram user ID. Optional in production, where it does not limit access. See below.            |
| `PREVIEW_ALLOWED_EMAIL_DOMAIN`     | Preview environment secret | Choose the exact domain of the mailboxes allowed to sign in, for example `example.org`. Subdomains are separate. |

To find your own Telegram ID, open **Telegram Desktop → Settings → Advanced → Export Telegram data**. Select account information, deselect unrelated data and choose JSON. In the private [account export](https://core.telegram.org/import-export), find `personal_information.user_id` in `result.json`. Copy only the digits. Keep the export outside the repository. The bot ID and your @username cannot identify the allowed person here.

## Check the settings

- **GitHub Actions** uses the [environment and repository inventory](../deployment/environments.md#check-the-inventory). Check the names and scopes without displaying values. The workflow takes `DEPLOY_TARGET` and `BACKUP_READY` from the dispatch form. The release helper sets `DEPLOY_ENV` and generates `PREVIEW_GENERATION`. Leave these out of the secret store.
- **Local development** uses a private `.env` for [Wrangler and bot polling](local-development.md). `AUTH_API_URL` controls the local polling destination. Keep `EMAIL_PREVIEW` local.
- **Local releases** read process environment variables. Follow the [dry run](../deployment/local-release.md#rehearse-without-publishing) for a rehearsal with disposable values. Supply the production `PUBLIC_URL` for both targets. The helper adds the preview subdomain when needed. A successful preflight validates settings locally and cannot confirm the provider accepts a key.
- **Documentation and PR checks** use optional repository variables. Set `DOCS_SITE_URL` to your [GitHub Pages origin](../deployment/github-pages.md#configure-a-fork). Set `PR_CI_APPROVER` to the GitHub login of the reviewer who can approve [PR checks](../contributing/testing-and-ci.md), or omit it to use the repository owner.

Personal Apple Shortcuts tokens are issued after sign-in under **Connections → Apple Shortcuts & Siri**. Each user copies their own token into the shortcut during [setup](../operations/troubleshooting.md#the-shortcut-never-asked-for-a-token). Keep these tokens out of deployment settings.
