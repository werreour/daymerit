---
title: Recover a failed release
description: Determine whether migrations, Worker uploads or preview cleanup ran before you retry.
---

Open the failed **Deploy** run and expand the last step that ran. A failed or cancelled run can leave changes in Cloudflare. **Check the last completed phase before retrying.** Use a fresh dispatch after fixing the cause. Only the first attempt can publish. Re-running failed checks can skip **publish** even if the run turns green.

## Before publication

| Last visible step or message                                              | What to check                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy is missing from Actions                                            | Confirm the workflow exists on the default branch and Actions is enabled. Choose `main` as the workflow source.                                                                                                                                             |
| Owner or branch check failed                                              | Use the owner login, the first attempt of a new dispatch and a valid branch in this repository. Check the [two branch fields](github-actions.md#fill-in-the-form).                                                                                          |
| `Missing release setting: PREVIEW_DATABASE_ID`                            | Set the preview D1 UUID as a **repository variable**. Confirm the preview database is dedicated to this app.                                                                                                                                                |
| `Invalid preview restriction:`                                            | Verify the named messenger administrator ID or phone number in the preview environment.                                                                                                                                                                     |
| `Invalid Discord application ID or public key.`                           | Use a 16–20 digit application ID starting with a nonzero digit and a 64-digit hexadecimal public key.                                                                                                                                                       |
| `Invalid WhatsApp number, account ID or verification token.`              | Use numeric phone and business account IDs, 7–15 digits for the sender number and at least 32 characters for the verification token.                                                                                                                        |
| `Invalid release setting`                                                 | Check the named [repository variable](environments.md#repository-variables) for invalid characters, a trailing slash, an invalid email or a malformed iCloud link.                                                                                          |
| `Set PUBLIC_URL to the production origin`                                 | Remove the preview prefix. Both targets use the same production URL as input.                                                                                                                                                                               |
| `Keep remote D1 identifiers out of the local Wrangler configuration`      | Restore the all-zero UUID in the local template. Save the real IDs as repository variables.                                                                                                                                                                 |
| `Missing queue or dead-letter queue`                                      | Check the Cloudflare account, `QUEUE_PREFIX` and all four [queue names](../self-hosting/quickstart.md#4-provision-queues-and-configure-secrets).                                                                                                            |
| `Invalid EMAIL_FROM sender`                                               | Use a verified Resend mailbox or a display name followed by the mailbox in angle brackets.                                                                                                                                                                  |
| `TELEGRAM_ADMIN_USER_ID must be one positive numeric Telegram user ID`    | Use one numeric owner ID without a leading zero, username or separators.                                                                                                                                                                                    |
| `Preview cannot reuse the production Apple Shortcut`                      | Set a dedicated preview template or omit `PREVIEW_APPLE_SHORTCUT_URL` for manual setup.                                                                                                                                                                     |
| Build, lint or browser failure                                            | Open the failed test log and `test-diagnostics` artifact if available. Reproduce locally with the [testing guide](../contributing/testing-and-ci.md). Test retries are bounded.                                                                             |
| Release baseline changed                                                  | Another release was recorded during testing. Review the new comparison and migrations before dispatching again.                                                                                                                                             |
| `Release digest mismatch`                                                 | Stop and investigate why the package differs from the checked bytes. Use a fresh dispatch after resolving it.                                                                                                                                               |
| `Missing or ambiguous Worker module.`                                     | Check the dry-run output for exactly one renderer WASM module and one of each chart font next to `worker.js`. Use matching build and publish tooling. See [migration 0031 rollback](../operations/backups-and-upgrades.md#upgrading-across-migration-0031). |
| `Release source, environment or configuration mismatch`                   | Check the pinned SHA and destination. Check for changed repository variables during the run. Both jobs must derive the same bindings and public site settings.                                                                                              |
| `Invalid preview restrictions.`                                           | Confirm the exact email domain under [preview secrets](environments.md#preview-access).                                                                                                                                                                     |
| `Preview requires a dedicated Telegram bot.`                              | Compare the preview bot username with the production bot name in repository variables. Use separate bots and tokens.                                                                                                                                        |
| `Invalid webhook secret or password pepper.`                              | Check the length and allowed characters in the secret manager. Preserve the existing pepper.                                                                                                                                                                |
| Missing release setting                                                   | Check [secret names and scope](environments.md#check-the-inventory). The check job needs the public repository variables. The publish job also needs the target environment credentials.                                                                    |
| Telegram bot mismatch or existing webhook                                 | Match the configured username to its token and inspect the bot's current webhook destination. Resolve ownership before making changes.                                                                                                                      |
| `Run production migrations and releases through GitHub Actions → Deploy.` | Local deployment stops if the target is production or unset. Use the [production workflow](production.md) after review.                                                                                                                                     |
| Cloudflare identity check or recovery gate                                | Confirm the account, token permissions, D1 name and UUID. Review [production prerequisites](production.md#decide-what-the-release-needs).                                                                                                                   |

In the standard workflow, **target** and **check** do not apply remote migrations or publish the app. A cancellation during **publish** requires closer inspection.

### Identify the failing resource

Use the last progress message to interpret `Release validation failed`. Before publication, inspect the reported configuration field. During the database identity check, a path of `name` or `uuid` points to the D1 response. Check the exact database name and UUID in the selected account. Preview requires the production database name with `-preview` appended.

For `Cloudflare request failed.`, check [token permissions](environments.md#cloudflare-permissions), the account ID and the resource in the current phase. This error can also occur during preview activation after the upload.

## After migrations started

Read the helper's progress messages in order. The first message marks the start of a phase, so a failed step may have partially completed it.

| Message                                   | What may already have changed                                             | Next check                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Applying D1 migrations                    | Some migrations may be in D1                                              | Compare applied names and schema to the pinned migration files. Check compatibility with the running Worker. |
| Publishing checked assets and Worker      | D1 has been upgraded and Cloudflare may have a new Worker                 | Check the active version, target bindings, domain and queues in Cloudflare.                                  |
| Checking published version                | The upload has completed                                                  | Check DNS, TLS and `/version.json` against the expected build.                                               |
| Checking and configuring Telegram webhook | The public build matched and Telegram may have registered the webhook     | Confirm its URL and connection count. For preview, check activation separately.                              |
| Validating preview Worker and D1 binding  | Reset may have started                                                    | Treat previous preview data as disposable. Confirm the active generation.                                    |
| Record verified candidate and fingerprint | Publication may have finished even if GitHub could not record the release | Compare the live build, database and webhook to the intended candidate before another run.                   |

If the live Worker cannot write to the current schema safely, keep writes paused. Release a compatible forward fix through GitHub Deploy. Never migrate production manually or copy user records for diagnosis. Any in-place [D1 recovery](../operations/backups-and-upgrades.md#check-recovery-readiness) requires separate authorization. Restoring an old Worker alone can leave it writing against an incompatible schema.

### First deployment to a new hostname

If the last message was **Checking published version**, [check DNS and TLS](../operations/troubleshooting.md#domain-lookup-fails-after-deployment). Once the hostname works, compare the live build ID, Worker version and applied migrations with the intended release. A new dispatch applies outstanding migrations and uploads the application again. Confirm the candidate and any remaining migration prerequisites first. For a verified production build that only needs webhook registration, the [local webhook helper](local-release.md#finish-production-webhook-registration) can complete that step without uploading again.

## Preview did not activate

A new preview Worker can serve public assets while account requests return HTTP 503. Check the allowlist settings and whether the release reached the reset phase. Verify the deployed Worker, the D1 binding and the generation in `preview_release` belong together.

If a guard rejects the target, fix the configuration. Never point preview at production, manually clear tables or copy a generation marker to silence the check. A fresh successful preview release will initialize an empty database. The production webhook helper cannot activate preview.

## Distinguish application and documentation failures

If **Quality → Publish documentation** failed, check GitHub Pages settings and the documentation build. An application release cannot fix a Pages deployment. If the site shows an older application build, compare the live `/version.json` first, then investigate [browser updates](../architecture/service-worker-and-caching.md).
