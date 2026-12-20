---
title: GitHub environments and secrets
description: Configure branch restrictions, Cloudflare token permissions, service credentials and the preview allowlist in the correct GitHub scope.
---

The [Deploy workflow](https://github.com/werreour/daymerit/blob/main/.github/workflows/deploy.yml) uses three places for settings. The repository holds shared identifiers. Each GitHub environment holds its own bot name and secrets. Values from local `.env` files stay on your machine.

## Create the environments

If you still need credentials, follow [Get tokens and keys](../self-hosting/credentials.md). It covers provider dashboards, the two values you generate yourself and [how to find the preview owner ID](../self-hosting/credentials.md#preview-access).

1. In the repository, open **Settings → Environments**. Create `preview` and `production` for the installations you operate. Check [GitHub environment availability](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) for your repository and plan.
2. In each, restrict deployment branches and tags to a selected **branch** named `main`. Leave required reviewers off for this workflow. The separate branch input can still select a trusted application branch.
3. Keep the two sets of credentials separate. Protect changes to `main` and review any selected branch as code that will run with access to the target's data and services.
4. Keep application credentials out of repository-wide secrets, the `github-pages` environment, build output and workflow inputs.

See [Messenger apps](preview.md#messenger-apps) for the Discord and WhatsApp secrets, callback URLs and preview restrictions for each target.

## Repository variables

In **Settings → Secrets and variables → Actions → Variables**, add repository variables. Keep the names in this table at repository scope only. The build runs outside both deployment environments and must see the same settings as the trusted publisher. These values can appear in the browser or release artifact. Put credentials only in the environment secrets below.

| Variable                           | What to set                                                                                                                                                                               |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKER_NAME`                      | Required. Production Worker name, for example `my-calendar`. Use lowercase letters, digits and hyphens. Reserve the `-preview` suffix.                                                    |
| `DATABASE_ID`                      | Required. Production D1 UUID. Preview also checks it before resetting data.                                                                                                               |
| `PUBLIC_URL`                       | Required. Production HTTPS origin, for example `https://calendar.example.org`. No path, port, query or trailing slash. Preview automatically uses `https://preview.calendar.example.org`. |
| `SUPPORT_EMAIL`                    | Required. Public mailbox for the footer, notices, settings and exports.                                                                                                                   |
| `DATABASE_NAME`                    | Optional. Defaults to `WORKER_NAME`. Set this to keep a different existing D1 name.                                                                                                       |
| `QUEUE_PREFIX`                     | Optional. Defaults to `WORKER_NAME`. For queues called `example-scoring` and `example-mail`, use `example`.                                                                               |
| `DOCS_SITE_URL`                    | Optional HTTPS origin for the documentation link and Pages build. Defaults to `https://docs.daymerit.io`.                                                                                 |
| `APPLE_SHORTCUT_URL`               | Optional production iCloud link. Only share a clean template which posts to this installation's `/shortcuts/message` and asks for a token on import.                                      |
| `PREVIEW_APPLE_SHORTCUT_URL`       | Optional independent template targeting the preview host. Deploy rejects reuse of the production link. Without a link for the selected target, users see manual setup.                    |
| `PREVIEW_DATABASE_ID`              | Required for preview. Dedicated disposable D1 UUID, different from production.                                                                                                            |
| `PRODUCTION_TELEGRAM_BOT_USERNAME` | Required for preview. Set the actual production bot username so Deploy can detect accidental reuse.                                                                                       |

### Worker origins and usage

The calendar uses `PUBLIC_URL`. Configure separate HTTPS origins for the following Workers. All production and preview domains must be distinct.

| Repository variable | Default and purpose                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `INFO_URL`          | `https://info.<app-host>` for Landing, Terms and Privacy                                                               |
| `PREVIEW_INFO_URL`  | `https://info.preview.<app-host>` for the preview site                                                                 |
| `STATS_URL`         | `https://stats.<app-host>` for the production dashboard                                                                |
| `PREVIEW_STATS_URL` | `https://stats.preview.<app-host>` for the preview dashboard                                                           |
| `COLLECT_USAGE`     | Optional `true` or `false`. Production collection defaults to enabled when an owner is set. Preview always enables it. |

Check DNS and certificate coverage for nested hostnames or set separate site and dashboard hostnames. The public Worker uses `<worker>-info` and calls the app through a service binding. The dashboard uses `<worker>-stats` in production and `<worker>-preview-stats` in preview. It shares D1, the password pepper and the Telegram bot username. Only the dashboard receives the read-only analytics token.

### Existing installations

Before the first release with this setup, copy the resource names, production D1 UUID and domain from your previously deployed configuration. Verify them in Cloudflare. Preserve any non-default database name and queue prefix. Set the public support address and any existing iCloud template URL. An app release is needed for variable changes to take effect.

- Set `PUBLIC_URL` to the production HTTPS origin for **both** targets, including local releases. Remove any old preview override. Deploy adds `preview.` and refuses a preview deployment if that prefix is already present.
- If preview used `PREVIEW_TELEGRAM_USER_ID`, save the same numeric ID under `TELEGRAM_ADMIN_USER_ID` in the preview environment. Remove the old secret after verifying the release.
- If you used Cloudflare's `send_email` binding, [verify your Resend domain](../self-hosting/email-delivery.md) and supply both `RESEND_API_KEY` and `EMAIL_FROM` before deploying. Keep each environment's existing `PASSWORD_PEPPER` unchanged.
- Deploy now verifies public site settings in the release manifest. Branches with older packaging scripts cannot pass that check. To restore older application behavior, apply the relevant changes to a branch with the current release tooling, review migration compatibility and release that branch.

## Environment variable

In **Settings → Environments → preview → Environment variables**, set `TELEGRAM_BOT_USERNAME` to the preview bot username. Repeat under `production` for the production bot. Use a bot username such as `MyCalendarPreviewBot`. The numeric ID of the person allowed to use the preview bot is a separate secret.

## Environment secrets

Under **Environment secrets** in each target, use the names below exactly. For example, a private vault entry named `PREVIEW_PASSWORD_PEPPER` goes into **preview → `PASSWORD_PEPPER`**. The environment selects which value GitHub supplies. See the [preview name mapping](preview.md#local-names-and-release-names) for the other local aliases and the settings that keep their prefixes.

| Name in GitHub                                                                                                                                               | What to supply                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID`                                                                                                                                      | The target account's 32-character hexadecimal ID. The D1 UUID and DNS zone ID are different identifiers.                                           |
| `CLOUDFLARE_API_TOKEN`                                                                                                                                       | Dedicated deployment token for the selected account and zone. See [Cloudflare permissions](#cloudflare-permissions).                               |
| `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY`                                                                                          | Optional group. Preview also requires `DISCORD_ADMIN_USER_ID`.                                                                                     |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_PHONE_NUMBER`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Optional group. Preview requires `WHATSAPP_ADMIN_PHONE` and optionally accepts [`WHATSAPP_EXTRA_PHONES`](preview.md#messenger-apps).               |
| `TELEGRAM_BOT_TOKEN`                                                                                                                                         | Token for the bot named by this environment's variable. The helper checks the bot identity and refuses to replace a different webhook URL.         |
| `TELEGRAM_WEBHOOK_SECRET`                                                                                                                                    | Separate random value of 32–256 base64url characters (letters, digits, `_` and `-`).                                                               |
| `PASSWORD_PEPPER`                                                                                                                                            | Stable random value of at least 32 characters. Preserve the existing value on upgrades. Losing it breaks verification of existing password proofs. |
| `XAI_API_KEY`                                                                                                                                                | A dedicated key for the target. Manual scoring requests use live services and can incur charges.                                                   |
| `XAI_MODEL` and `XAI_ROUTER_MODEL`                                                                                                                           | Optional model overrides. Omit to use the [configured defaults](../self-hosting/configuration.md#environment-variables-and-secrets).               |
| `EMAIL_FROM`                                                                                                                                                 | Verified sender, for example `Daymerit Preview <preview@notify.example.org>`. Required in both environments.                                       |
| `RESEND_API_KEY`                                                                                                                                             | Sending key for that domain. Required in both environments. Use separate Resend keys.                                                              |

### Voice recognition

For both preview and production, enable **Chat** and **Voice** on that environment’s [xAI key](https://grok.com/dashboard/api-keys). Keep the configured chat and router models enabled. Voice notes use two [speech-to-text requests](https://docs.grok.com/developers/model-capabilities/audio/speech-to-text) and one router comparison when there is text to compare. Each request can incur charges.

When publishing the app, Deploy reads the key’s endpoint permissions. If Voice is “not listed”, check that the correct key has Voice enabled. “Could not verify” means Deploy could not read the permissions, so check the key directly in the dashboard. Neither warning stops deployment. This check sends no audio and does not verify billing, model availability or the quality of recognition. If typed messages work but voice notes fail, check **Voice** on the key for that environment. Changing permissions on the same key requires no new GitHub secret.

### Optional production statistics

Set `STATS_ACCOUNT_ID` in the **production** environment to the top-level `id` from the signed-in owner's `/api/profile`. Both verified email and linked Telegram sign-in work for that account. The separate `users.service` reporting flag grants no access. [Preview reports](preview.md#test-the-dashboard) use the linked Telegram tester and need no analytics credentials.

To include live Cloudflare metrics, store a dedicated Account Analytics Read token in the production secret `CF_ANALYTICS_API_TOKEN`. Deploy uses the analytics token only when `STATS_ACCOUNT_ID` is set. Never reuse the deployment token. Deploy after changing or removing secrets. See [product statistics and referrals](../self-hosting/configuration.md#product-statistics-and-referrals).

### Preview access

Set `TELEGRAM_ADMIN_USER_ID` in the preview environment. You can also supply the same ID in production, where it grants no additional privileges and places no restriction on Telegram users. Only preview requires the email domain below.

| Name                           | Example       | Rule                                                                                       |
| ------------------------------ | ------------- | ------------------------------------------------------------------------------------------ |
| `TELEGRAM_ADMIN_USER_ID`       | `123456789`   | One positive numeric Telegram **user** ID, with no leading zero, spaces or list separators |
| `PREVIEW_ALLOWED_EMAIL_DOMAIN` | `example.org` | Exact mailbox domain, with an optional leading `@`. Subdomains are separate.               |

The **sender** domain and **permitted recipient** domain have different roles. You can use a separate preview address on an [already verified Resend domain](https://resend.com/docs/knowledge-base/how-do-I-create-an-email-address-or-sender-in-resend). Create a separate sending-only key scoped to that domain. Daymerit checks the recipient domain. See [email delivery](../self-hosting/email-delivery.md) for provider selection and verification.

## Cloudflare permissions

Create a dedicated custom API token for each installation. Select the Cloudflare account that owns its Worker, D1 and queues. Scope zone permissions to the zone containing its hostname. For `preview.example.org` this will usually be `example.org`.

| Scope   | Permission                                             | Used for                                                                       |
| ------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Account | Workers Scripts Edit or equivalent Workers Editor role | Deploy the Worker, assets, bindings and schedules, and inspect Worker settings |
| Account | D1 Edit                                                | Verify the database, run migrations and initialize preview                     |
| Account | Queues Edit                                            | Verify all four queues before migrations and configure consumers               |
| Zone    | Zone Read                                              | Resolve the target zone                                                        |
| Zone    | Workers Routes Edit                                    | Connect or update the custom domain                                            |

Cloudflare may label write access **Edit** or **Write**. Check [Workers roles and scope](https://developers.cloudflare.com/workers/authorization/workers/) and [API token permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/). For a new Worker, make sure the token can create it or provision it first. Restrict access to the intended Worker where supported. Account-wide D1 or queue rights may still include other resources. Separate tokens give independent revocation, and separate accounts give a stronger isolation boundary.

## Check the inventory

Before dispatch, check the selected environment in GitHub. From a checkout of the intended repository, these optional GitHub CLI commands list **names only**.

```sh
gh repo view --json nameWithOwner --jq .nameWithOwner
gh variable list --json name --jq '.[].name'
gh variable list --env preview --json name --jq '.[].name'
gh secret list --env preview --json name --jq '.[].name'
```

Substitute `production` to inspect that environment. Check the actual provider account, bot name, sender and token permissions separately. A list of names cannot verify the values. Keep a protected backup of the password pepper and other stable credentials. GitHub cannot return secret values for recovery. Retire old copies only after a successful release and sign-in check for that installation.

Continue to [preview](preview.md) or [production](production.md).
