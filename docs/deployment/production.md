---
title: Release to production
description: Check the release candidate, prepare the database, run the production workflow and verify the live installation.
---

Production serves real accounts. Only the [GitHub Deploy workflow](github-actions.md) may apply production migrations. It runs them before uploading code. Never clone or export user data, including for verification or recovery tests. Review the candidate **before** dispatching.

## Keep production online

Every deployment must preserve service availability. Keep the site, APIs, bots, webhook deliveries, queue consumers and scheduled jobs running during checks, migrations, rollout and verification. Do not install a maintenance page, block traffic or disable schedules for a release.

Deploy applies migrations before uploading the Worker. Rehearse each intermediate state with synthetic data, including the running Worker on the upgraded schema, cached clients, queued messages and retries. If any step would interrupt service, split the change across deployments.

1. Add compatible schema changes and deploy readers and consumers that accept both formats. Keep producing the old format.
2. Once every consumer can handle the new format, switch producers and writers. Backfill in bounded, restartable batches if needed. Keep retries idempotent.
3. Remove old fields, formats and bindings in a later release only after verifying that old clients, queued work, retries and the rollback version no longer depend on them.

### Converting an existing 0034 installation

An empty target can apply the full migration history. For a populated installation, keep the old database in place and use the forward migrations. Never copy account data or import production records into the rehearsal. Use metadata to check the database identity, applied migration names and D1 Time Travel bookmark.

Before 0039, Deploy checks that every target fits in exact hundredths. It then removes revision counters left behind by a deleted account only when no events, daily summaries or monthly summaries remain for that account. The cleanup can commit even if a later migration fails. It is safe to repeat. If a target would lose precision or a revision still has calendar data without an owner, the upgrade stops for review.

1. Rehearse the transition with synthetic accounts, outstanding jobs, active sessions, duplicate event IDs across accounts and a keyed Shortcuts retry. Check reference integrity, rollups, time conversion, identity mapping and post-upgrade replay.
2. Run Deploy at the reviewed revision with scope `transition`, recovery readiness confirmed and `upgrade_ready` unchecked. Only this scope builds the pinned 0034 source and its public shell alongside the new version. It expands D1 through 0039, then uploads a temporary Worker. Verify the migration list and the `X-Daymerit-Transition` revision on `/version.json`. Wait for every older Worker, consumer and in-flight task to retire. Exercise the app, webhook responses, Discord Gateway, queues and cron on synthetic fixtures before relying on this handoff.
3. At the same revision, deploy `site` and check the new Terms and Privacy pages. The bridge exposes the site binding. It records configured site metrics using the current database format, including campaign expiry in seconds before conversion and milliseconds afterwards. The old app continues to serve its own assets until the database switches. An old tab may need a reload after that switch.
4. For this one conversion, supply installation-specific IDs through production environment secrets only. If excluding the approved tutorial fixture, set both `TUTORIAL_ACCOUNT_ID` and `TUTORIAL_ACCOUNT_EMAIL`. The trigger verifies the exact account, address and obsolete scheme. Any remaining unsupported credential blocks conversion. If the transition log requests `NEXT_STATS_ACCOUNT_ID`, generate a fresh `acct_<uuid>` and save it under that name in the production environment. Keep the existing numeric `STATS_ACCOUNT_ID` in place. The conversion reads it directly and assigns that account the new UUID. Keep the same pair on retries. Existing UUIDs remain stable and need no extra setting. The helper also binds the verified Telegram bot identity for delivery deduplication.
5. Deploy `all` at that same revision with both readiness inputs. The publisher checks the live transition revision and both legal pages. The temporary Worker records active legacy work in D1, including deferred replies. Deploy submits migrations 0040 through 0051 with their original history entries in one guarded query. An active legacy request or unexpired registration or reset mail job without an owner aborts the conversion. Let the old consumer finish delivery before retrying. New work selects the current handlers and assets when 0051 is visible. The final release removes the temporary routing and publishes the dashboard.
6. Verify all surfaces, sign-in, scheduled recovery and the applied migration names. If you staged a new UUID, set `STATS_ACCOUNT_ID` to that same UUID before the next release and remove `NEXT_STATS_ACCOUNT_ID`. Remove both tutorial settings. Never print account records or mappings.

**If conversion stops**, inspect the migration names and check service health before another dispatch. A guide over 60,000 UTF-8 bytes or an unfinished delivery with no verifiable provider needs resolution first. Do not truncate a guide or assign a guessed provider. Terminal receipts retain their digests. Cleanup removes obsolete proof requests, OAuth codes and Shortcut locks for missing owners, scrubbed completed jobs without a turn and unused message reservations. The selected tutorial account is excluded separately before conversion, so its removal can survive a failed attempt.

The one-time conversion recognizes the original `legacy_owner` marker only after the owner has a matching or newer scoring guide and no calendar events or threads remain under the legacy placeholder. The account keeps its current guide and the higher revision counter. Unexpected markers or conflicting documents stop the transaction. Unattached operation receipts from before 0024 can be retired after seven days only if their account has no unfinished turns. A receipt still needed for a retry blocks conversion. Read the reported check name and verify the applied migration names before a new dispatch.

Through 0039 the transition Worker uses the old schema. Legacy reporting is disabled during this interval. The packaged legacy handlers use the same `COLLECT_USAGE` switch as the new handlers. Configured usage, cost and referral counters continue without dashboard credentials. Deploy retries a confirmed busy guard up to five times. If work stays active, retry later. After a timeout, check migration history first. Static GET and HEAD requests for known files read the migration marker without creating work records. Dynamic HTTP requests renew a one-minute marker every 15 seconds, including while deferred work is pending. Background jobs renew a 20-minute marker every five minutes. Keep the transition cleanup step before 0050. It removes orphaned shortcut locks that cannot be converted to the new schema. If an intermediate migration from 0040 through 0050 is the latest applied migration, stop and investigate recovery. After 0051, leave the transition Worker serving the current schema if the final upload fails. Retry the current release. Never roll back to the original 0034 Worker on that schema. Verify transactional failure and request latency on a synthetic target before authorizing a live cutover.

### Bot scoring checkpoints

Deploy the compatibility release first. It accepts both the original rule-based calls and calls carrying `oneOffPoints`, including inside `batch_events`. It still advertises only the original format. Verify that all consumers run this version before enabling one-off writes in a separate release. After enabling them, roll back only to a version that understands both formats. The earliest safe rollback version for one-off writes is `3d13b7a`. An older Worker could reject a pending call before checking its receipt and cause a duplicate entry.

## Decide what the release needs

| Situation                                        | Before running Deploy                                                                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First release to an empty D1                     | Confirm the account, exact database name and UUID, and that no application data exists. The initial schema counts as pending migrations.                        |
| Existing installation with no pending migrations | Confirm the database's applied migration history and compatibility with the intended Worker. Leave `backup_ready` unchecked if there are no pending migrations. |
| Existing installation with pending migrations    | Verify D1 Time Travel metadata, rehearse on synthetic data, verify compatibility at every step and split incompatible changes before dispatch.                  |
| Unsure what a previous run changed               | [Inspect migration and Worker state](recovery.md#after-migrations-started) before selecting a candidate.                                                        |

The confirmation records the operator's decision. It does not export data, pause requests or perform recovery. An unchecked box blocks production when the helper finds pending migrations. Review migration filenames and contents independently. A previous release record alone cannot tell you whether another process applied SQL.

## Check the candidate

On the first upgrade from a configuration with hard-coded resource names, compare the old queue names with `WORKER_NAME`. If their prefix differs, set `QUEUE_PREFIX` to the part before `-mail` and `-scoring`. Deploy checks for both queues and both dead-letter queues in the target account before applying migrations.

1. Confirm the production Worker, hostname, D1 UUID, queues and [GitHub environment](environments.md). Verify the bot and webhook belong to this installation. Preserve the existing password pepper.
2. Identify the last deployed SHA in GitHub and compare it with the branch you intend to release. Check changes to `migrations/`, `wrangler.jsonc`, dependencies, workflows and release scripts. Keep the branch stable until GitHub pins it.
3. Check out the reviewed candidate commit and set the production `WORKER_NAME` and any `DATABASE_NAME` override locally. For an existing installation, compare the names returned by D1 with the files in the checkout. The tracked Wrangler file only describes the local database, so query the remote database by its verified name.

```sh
npx wrangler whoami
npx wrangler d1 execute "${DATABASE_NAME:-${WORKER_NAME:?Set WORKER_NAME}}" --remote \
  --command="SELECT name FROM d1_migrations ORDER BY name"
git ls-files 'migrations/*.sql'
```

A new empty database has no `d1_migrations` table yet. If it is missing on an existing installation, verify the target and schema history before proceeding. Follow [D1 recovery and upgrades](../operations/backups-and-upgrades.md) for the applicable migrations. Keep the matching Worker version, release SHA and D1 bookmark in the restricted release record. Validate migration behavior only with synthetic fixtures.

:::caution[Upgrading through 0022–0026]
Earlier Workers lack the new approval checks. Prepare a [compatible upgrade path](../operations/backups-and-upgrades.md#upgrading-across-migrations-00220026) before dispatch. Existing sessions and pending logins expire. Tell users to sign in again and restart pending email changes.
:::

Upgrade from 0031 through [messenger and calendar migrations 0032–0034](../operations/backups-and-upgrades.md#messenger-and-calendar-migrations-00320034) with traffic and background jobs running. The previous Worker can keep writing throughout this upgrade.

## Run production

Open **Actions → Deploy → Run workflow**. Keep **Use workflow from** on `main`. Enter the reviewed application branch, choose `production` and check `backup_ready` only when required preparations are complete. For the first deployment, confirm the verified empty target before checking the box.

Watch **target**, **bundle**, all four **check** jobs and **publish**. Confirm that the pinned SHA and migration summary match the review. The workflow continues automatically. If you interrupt a run, inspect its [last completed phase](recovery.md) before assuming any remote operation was prevented.

## Verify the live service

After rollout, verify the Worker version, D1 binding, applied migrations, active queues, cron schedules and build ID. Check the target's public endpoint with your actual hostname.

```sh
curl -fsS https://calendar.example.org/version.json
```

- Match `buildId` to the release summary. Bring an already-open browser tab to the foreground and check that it updates to the new generation.
- For Discord, verify the registration of `/start`, `/merge` and `/unlink` in the publish log. Set the production app’s interactions endpoint to the production origin plus `/webhook/discord` once the Worker can receive requests.
- Confirm the expected sign-in options and Telegram webhook. The workflow checks the webhook endpoint and registration. It does not sign in as a user or deliver an end-to-end test message.
- Exercise calendar changes, scoring and integrations with synthetic fixtures in isolation. Keep production release checks to public endpoints, configuration and operational metadata.
- Watch Workers Logs, queue backlogs and dead letters. See [delivery troubleshooting](../operations/troubleshooting.md) for a missing email or delayed Telegram reply.

Record the deployed SHA, build ID, URL and any migration or recovery notes. Production releases leave preview data untouched. If verification fails, use the [recovery guide](recovery.md).
