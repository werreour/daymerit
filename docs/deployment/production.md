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

### New and existing databases

For a fresh installation, Deploy applies every migration in order to an empty database. No data import or intermediate Worker is required. After setup, keep the same database and apply forward migrations through Deploy.

On both preview and production, an existing database must have a continuous migration history through at least `0051_session_applications.sql`. Check the applied names against the release files before dispatch. If any application tables exist without a matching history, stop and investigate. [Older installations](../operations/backups-and-upgrades.md#legacy-installations) require a separately rehearsed upgrade.

### Bot scoring checkpoints

Before changing the format of queued work, verify that every consumer can read both the old and new formats. This includes original rule-based calls and calls carrying `oneOffPoints`, including those inside `batch_events`. A consumer that rejects an old call before checking its receipt can create a duplicate entry.

Only roll back to a Worker that supports the installed schema and both checkpoint formats. Never deploy a Worker built for a pre-0051 schema against the current database. If no compatible release exists, ship a forward fix.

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
