---
title: GitHub environments and secrets
description: Configure branch restrictions, Cloudflare token permissions, service credentials and the preview allowlist in the correct GitHub scope.
---

The [Deploy workflow](https://github.com/werreour/daymerit/blob/main/.github/workflows/deploy.yml) uses three places for settings. The repository holds shared identifiers. Each GitHub environment holds its own bot name and secrets. Values from local `.env` files stay on your machine.

## Create the environments

1. In the repository, open **Settings → Environments**. Create `preview` and `production` for the installations you operate. Check [GitHub environment availability](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) for your repository and plan.
2. In each, restrict deployment branches and tags to a selected **branch** named `main`. Leave required reviewers off for this workflow. The separate branch input can still select a trusted application branch.
3. Keep the two sets of credentials separate. Protect changes to `main` and review any selected branch as code that will run with access to the target's data and services.
4. Keep application credentials out of repository-wide secrets, the `github-pages` environment, build output and workflow inputs.

## Repository variables

Under **Settings → Secrets and variables → Actions → Variables**, add these for preview. Keep them available to the jobs that run before GitHub loads the target environment.

| Variable                           | Value                                                                                                                                  |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `PREVIEW_DATABASE_ID`              | The UUID returned when you create the dedicated preview D1. The packaging job needs this value.                                        |
| `PRODUCTION_TELEGRAM_BOT_USERNAME` | The actual production bot username. The helper rejects a preview bot with the same name. Update this if you rename the production bot. |

The production D1 UUID lives in your own `wrangler.jsonc`. The optional `DOCS_SITE_URL` repository variable sets the documentation origin for Quality.

## Environment variable

In **Settings → Environments → preview → Environment variables**, set `TELEGRAM_BOT_USERNAME` to the preview bot username. Repeat under `production` for the production bot. Use a bot username such as `MyCalendarPreviewBot`. The numeric ID of the person allowed to use the preview bot is a separate secret.

## Environment secrets

Under **Environment secrets** in each target, use the names below exactly. For example, a private vault entry named `PREVIEW_TELEGRAM_BOT_TOKEN` goes into **preview → `TELEGRAM_BOT_TOKEN`**. The environment selects which value GitHub supplies.

| Name in GitHub                     | What to supply                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID`            | The target account's 32-character hexadecimal ID. The D1 UUID and DNS zone ID are different identifiers.                                                            |
| `CLOUDFLARE_API_TOKEN`             | Dedicated deployment token for the selected account and zone. See [Cloudflare permissions](#cloudflare-permissions).                                                |
| `TELEGRAM_BOT_TOKEN`               | Token for the bot named by this environment's variable. The helper checks the bot identity and refuses to replace a different webhook URL.                          |
| `TELEGRAM_WEBHOOK_SECRET`          | Separate random value of 32–256 base64url characters (letters, digits, `_` and `-`).                                                                                |
| `PASSWORD_PEPPER`                  | Stable random value of at least 32 characters. Preserve the existing value on upgrades. Losing it breaks verification of existing password proofs.                  |
| `XAI_API_KEY`                      | A dedicated key for the target. Manual scoring requests use live services and can incur charges.                                                                    |
| `XAI_MODEL` and `XAI_ROUTER_MODEL` | Optional model overrides. Omit to use the [configured defaults](../self-hosting/configuration.md#environment-variables-and-secrets).                                |
| `EMAIL_FROM`                       | Verified sender, for example `Daymerit Preview <preview@notify.example.org>`. Required on preview. Set your own value on production to avoid the upstream fallback. |
| `RESEND_API_KEY`                   | Sending key for that domain. Required on preview and for production without a configured Cloudflare `EMAIL` binding.                                                |

### Two extra secrets for preview

| Name                           | Example       | Rule                                                                                       |
| ------------------------------ | ------------- | ------------------------------------------------------------------------------------------ |
| `PREVIEW_TELEGRAM_USER_ID`     | `123456789`   | One positive numeric Telegram **user** ID, with no leading zero, spaces or list separators |
| `PREVIEW_ALLOWED_EMAIL_DOMAIN` | `example.org` | Exact mailbox domain, with an optional leading `@`. Subdomains are separate.               |

The **sender** domain and **permitted recipient** domain have different roles. You can use a separate preview address on an [already verified Resend domain](https://resend.com/docs/knowledge-base/how-do-I-create-an-email-address-or-sender-in-resend). Create a separate sending-only key scoped to that domain. Daymerit checks the recipient domain. See [email delivery](../self-hosting/email-delivery.md) for provider selection and verification.

## Cloudflare permissions

Create a dedicated custom API token for each installation. Select the Cloudflare account that owns its Worker, D1 and queues. Scope zone permissions to the zone containing its hostname. For `preview.example.org` this will usually be `example.org`.

| Scope   | Permission                                             | Used for                                                                       |
| ------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Account | Workers Scripts Edit or equivalent Workers Editor role | Deploy the Worker, assets, bindings and schedules, and inspect Worker settings |
| Account | D1 Edit                                                | Verify the database, run migrations and initialize preview                     |
| Account | Queues Edit                                            | Configure the queue consumers during deployment                                |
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
