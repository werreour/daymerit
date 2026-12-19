---
title: D1 recovery and upgrades
description: Check Cloudflare recovery metadata, rehearse schema changes with synthetic data and release through GitHub Actions.
---

**Never clone, export, download or copy user data.** This includes partial extracts, temporary backups, review artifacts and data for testing or troubleshooting. Keep production records in Cloudflare. Use synthetic data for every rehearsal, including preview. A release never requires access to user records.

## Check recovery readiness

For an existing installation, verify the Cloudflare account, database name and UUID against the [production settings](../deployment/production.md#check-the-candidate). Check [Cloudflare D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) for the target database. With the verified names in the environment, this command returns recovery metadata only.

```sh
npx wrangler d1 time-travel info "${DATABASE_NAME:-${WORKER_NAME:?Set WORKER_NAME}}"
```

The output may include a suggested restore command. **Never run it as a check.**

Check the plan before each migration. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) covers the last **7 days on Workers Free** or **30 days on Workers Paid**. A bookmark cannot extend that window. Once a recovery point expires, Daymerit has no independent copy to restore from.

Confirm that a current bookmark is available. Keep the bookmark, time, Worker version and release SHA in the restricted release record. Keep the original `PASSWORD_PEPPER` in the secret manager so existing password hashes remain usable. For a first installation, verify the newly provisioned empty target by its identity and schema metadata.

An in-place Time Travel restore affects the **entire database** and can discard writes after the selected point. Never run one as a test or as an automatic response to a failed deployment. [Check the last completed phase](../deployment/recovery.md#after-migrations-started) and prefer a compatible forward fix through Deploy. Any in-place recovery requires separate explicit authorization after assessing lost writes, account deletions, queued work and Worker compatibility. Pause writers and coordinate the matching Worker before resuming service.

## Rehearse with synthetic data

Run `npx vitest run tests/data/migrations.test.ts` against the repository fixtures. The test creates a fresh SQLite database, inserts synthetic records, applies the migration history and exercises a local SQLite restore. This tests schema behavior, not Cloudflare recovery. For the specific upgrade, also apply the pending SQL to an isolated local database at the previous schema version with invented fixtures. Check constraints, integrity, triggers, summaries and compatibility with the current and proposed Worker. Never use a production snapshot.

For example, run this from the repository root with Node.js 22.16 or later to rehearse the upgrade from 0026 to 0027. It creates a database entirely in memory. For another upgrade, change the migration boundary and the SQL files to apply, then choose fixtures that exercise the affected tables.

```sh
node --input-type=module <<'JS'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync(':memory:')
const apply = async name => db.exec(await readFile('migrations/' + name, 'utf8'))
for (const name of (await readdir('migrations')).sort()) {
  if (name.endsWith('.sql') && name < '0027') {
    await apply(name)
  }
}
db.exec("INSERT INTO users (id) VALUES ('fixture')")
await apply('0027_user_theme.sql')
console.log(db.prepare('SELECT id, theme FROM users').all())
console.log(db.prepare('PRAGMA integrity_check').all())
console.log(db.prepare('PRAGMA foreign_key_check').all())
db.close()
JS
```

The existing row should have a null theme. The integrity check should return `ok` and the foreign key check should return no rows.

## Forward-Only Migration Policy

- Add new numbered migrations to [migrations/](https://github.com/werreour/daymerit/tree/main/migrations). Never edit an applied migration.
- Only [GitHub Actions → Deploy](../deployment/github-actions.md) may apply production migrations. Its **publish** job applies pending SQL before uploading the Worker. Never run production SQL migrations from a workstation or another job.
- Complete reviews and fixes before dispatch. For pending production migrations, confirm `backup_ready` after checking the empty target or Time Travel metadata, synthetic rehearsal, and compatibility throughout the rollout. The input records readiness. It never requests a data export. See the [production checklist](../deployment/production.md).

### Keep deployments online

Follow the [production rollout sequence](../deployment/production.md#keep-production-online). A Time Travel bookmark can be recorded while traffic continues. If an upgrade would break an existing writer or consumer, defer dispatch and ship a compatible intermediate version first.

### Legacy installations

The notes on migrations 0018–0034 below describe historical upgrades. Current Deploy requires a [continuous history through 0051](../deployment/production.md#new-and-existing-databases) for an existing database on either target. Selecting an older application branch cannot change that requirement. If your installation predates that schema, stop before dispatch. Prepare and review a separate upgrade that supports the running Worker, queued work and all intermediate schemas. Rehearse each stage with synthetic data.

### Recovery with incompatible writers

These precautions apply only to incident recovery when a Worker cannot safely handle the schema, queued work or active connections. Planned rollbacks must keep the service online and retain compatible consumers. Prefer a compatible forward fix. If recovery requires isolating a writer, restrict the interruption to affected operations and preserve pending updates.

The publisher needs to fetch `/version.json` and send three non-mutating probes to `POST /webhook`. It expects HTTP 403 for a missing or incorrect webhook secret and HTTP 400 for an authenticated invalid payload. A blanket maintenance page or a block on all webhook requests will fail verification after upload. Keep the pause independent of webhook registration. If you operate a reverse proxy that can inspect request bodies, one option is to forward the publisher's empty object and JSON `null` probes to the Worker for normal validation and temporarily return HTTP 503 for real updates. Daymerit does not provision this proxy. Verify that your ingress supports the required controls and rehearse recovery on synthetic fixtures. Keep it short. [Telegram limits delivery retries](https://core.telegram.org/bots/api#setwebhook), so a long outage can lose updates.

For Discord, block new interactions at `/webhook/discord`, including Start and Resume. Existing chats receive messages through the outbound Gateway socket. Each accepted message restarts its 15-minute idle timer. Leave the current Worker running until all chats expire and the Durable Object alarm closes the last socket. Verify the idle close and absence of new work with aggregate telemetry. A fixed wait from the start of maintenance is insufficient. If traffic continues or you cannot confirm the drain, defer the rollback. Rehearse this sequence with synthetic chats in `tests/messengers/discord.test.ts`. Block `/webhook/whatsapp` separately. Keep the verification probes described above reachable.

**Deploy registers the webhook again.** Removing it in Telegram alone can allow delivery to resume before you have finished verification. Keep the maintenance rule in place until the database and Worker are ready. Verify the [last completed phase](../deployment/recovery.md#after-migrations-started) before restoring traffic.

## Upgrading Across Migration `0018`

The sections on migrations 0018–0031 are [historical compatibility notes](#legacy-installations). Current Deploy cannot perform these upgrades on an existing legacy database.

Migration [0018_tenant_event_pk_and_order_indexes.sql](https://github.com/werreour/daymerit/blob/main/migrations/0018_tenant_event_pk_and_order_indexes.sql) rebuilds the `events` table in place to change its primary key from `PRIMARY KEY (id)` to `PRIMARY KEY (user_id, id)` and recreates all `events` indexes and revision/summary triggers.

### Compatibility across primary key changes

Older Worker versions execute `INSERT INTO events ... ON CONFLICT(id) DO NOTHING`. After migration `0018` changes the primary key to `(user_id, id)`, SQLite rejects `ON CONFLICT(id)` because `(id)` is no longer a unique constraint. Conversely, new Worker code using `ON CONFLICT(user_id, id)` fails against a pre-`0018` schema.

Do not upgrade directly across this boundary with an incompatible Worker. Prepare an intermediate release whose event writes work with both key layouts. Rehearse both layouts and duplicate handling with synthetic fixtures. Verify the D1 Time Travel bookmark and use GitHub Deploy for the schema change only after compatible writers are live. Verify the Worker, migration status, queues and webhook before retiring the compatibility code.

## Upgrading Across Migration `0019`

Migration [0019_point_targets.sql](https://github.com/werreour/daymerit/blob/main/migrations/0019_point_targets.sql) is strictly additive: it creates the `user_targets` table with `ON DELETE CASCADE` to `users(id)` and **no backfill**, and does not rebuild existing tables. Accounts without a row read the default `20/day` (`usesDefaultTarget: true`), so older Workers remain compatible.

## Upgrading Across Migration `0020`

Migration [0020_email_change_challenge.sql](https://github.com/werreour/daymerit/blob/main/migrations/0020_email_change_challenge.sql) rebuilds `email_challenges` in place to expand `CHECK(purpose IN ('register','verify','attach','reset','change_email'))`—preserving all existing rows, columns, defaults, and both existing indexes (`email_challenges_expiry` and `email_challenges_user_active`)—and adds four indexes (`email_challenges_email`, `email_challenges_user`, `oauth_tokens_grant`, and `bot_operations_user`) so account deletion and email removal avoid full-table scans. GitHub Deploy applies `0020_email_change_challenge.sql` **before** deploying the new Worker (otherwise `change_email` inserts violate the older `CHECK` constraint). The previous Worker build remains compatible after `0020` is applied, and the rebuild and index creation are quick and do not require a write pause.

## Upgrading Across Migration `0021`

Migration [0021_shortcut_tokens.sql](https://github.com/werreour/daymerit/blob/main/migrations/0021_shortcut_tokens.sql) is strictly additive: it creates the `shortcut_tokens` table (`user_id` PK with `ON DELETE CASCADE` to `users(id)`, unique `token_hash`, `created_at`, nullable `last_used_at`) with **no backfill** and no table rebuild. GitHub Deploy applies `0021_shortcut_tokens.sql` **before** deploying the new Worker because `profileForUser()` queries `shortcut_tokens` in its batched profile read. The previous Worker build remains compatible after `0021` is applied, and no write pause is required.

## Upgrading across migrations 0022–0026

These migrations invalidate existing [sessions and pending logins](../architecture/storage-and-schema.md#sign-in-sessions-and-credentials). Pending email changes must restart. An older Worker lacks the new approval checks. Before upgrading a legacy installation, prepare intermediate releases that enforce the approval rules, provision both queues and their dead-letter queues, and support pending jobs from the previous release. Verify Time Travel readiness and rehearse each stage with synthetic fixtures. Defer the upgrade if any intermediate state would bypass approvals or interrupt service.

Monitor the five-minute and 03:00 UTC handlers, queue backlog and dead letters. Cleanup saturation logs indicate that eligible rows remain for later passes. Preview app activation (`app` or `all`) clears application rows and changes the generation after verification.

## Upgrading across migration 0027

Migration `0027_user_theme.sql` adds a nullable `theme` column to `users`. Existing rows keep a null preference and older Workers can still read and write accounts. This migration alone requires no write pause. GitHub Deploy applies it before deploying the new Worker. Session, Telegram and Shortcuts lookups also need the column. After a recovery to an earlier schema, verify Worker compatibility before reopening traffic.

## Upgrading across migrations 0028–0029

GitHub Deploy applies both migrations before publishing the Worker. Neither requires a write pause or session reset. Older Workers ignore the new reporting tables, `users.service` and the nullable `visit_digest` columns. After recovery to an earlier schema, verify Worker compatibility before reopening traffic. See [storage and schema](../architecture/storage-and-schema.md) for retention and the effect of deleting an account.

## Upgrading across migration 0030

GitHub Deploy adds `users.terms_accepted` and backfills existing users before publishing the Worker. No write pause or session reset is required for the schema change. An older Worker can still insert accounts with the new default of 0 during rollout or rollback. The current Worker checks the flag on Telegram sign-in and before scoring. Any account created by an older Worker during that interval, including an email account, may need to accept the terms on first use of Telegram. Redeploying the current Worker does not repeat the backfill. Reload registration tabs after updating. Older tabs can keep polling after Telegram approval or fail to submit the new email registration proof. Reloading within the ten-minute window resumes the Telegram prompt. Reopen an email link to retry in a fresh tab.

On rollback, reset the browser shell at `/?reset-sw=1` to match the Worker. In particular, a Worker requiring agreement at Telegram request time rejects the new client's initial request. Workers predating the agreement flow do not enforce it. Restart unfinished registrations after rollback.

## Upgrading across migration 0031

GitHub Deploy creates `telegram_introductions` and two triggers before publishing the Worker. No write pause or session reset is required. Existing accounts receive the introduction on their next eligible Telegram message. Unlinking or moving a Telegram identity closes pending confirmations.

Keep the current consumer for planned rollbacks. During emergency recovery with an incompatible consumer, [isolate incoming Telegram updates](#recovery-with-incompatible-writers), preserve pending updates and keep the deployment probes reachable. Stop any local pollers for this installation. Let the current Worker drain the scoring queue and verify that no unfinished `scoring_work` remains before switching versions. An older Worker cannot process queued audio or resume a partially completed batch safely. It ignores the introduction table and cannot act on pending confirmations.

Deploy runs the publisher from the dispatch commit on `main`. Its package checks require the renderer, four font modules and the matching Wrangler rules. Selecting a branch built before this release fails those checks. Prepare a reviewed rollback commit on `main` that reverts the incompatible application and release tooling together. Keep the applied migration file and its schema intact. Dispatch Deploy from that commit with `main` as the application branch. Verify the Worker, queues and webhook before restoring traffic.

## Routine Operator Procedures (Manual)

- **User data export**: Users can self-serve Markdown ZIP downloads (`README.md`, `account.md` including point target settings, `scoring-guide.md`, `days/*.md`) from **Settings → Account and data → Download my data** ([src/client/settings/data-export.ts](https://github.com/werreour/daymerit/blob/main/src/client/settings/data-export.ts)). Bot conversation history (`bot_threads`, `bot_turns`, `bot_operations`) and security/session records are intentionally excluded from the browser download.
- **Account deletion** requires recent authentication and the localized confirmation phrase in Settings. One D1 batch removes account data and pending mail, including Shortcuts credentials and bot operations. Cascades and triggers clear related approvals and cancel queued scoring. After commit, the Worker attempts one final notification to a verified address without retaining a retry job. See [account management](../architecture/auth-and-accounts.md).
- **Advance shutdown or inactivity notices**: Give at least one month’s notice by linked email or Telegram. Hashed WhatsApp and Discord IDs cannot receive outbound notices. If direct contact is unavailable or fails, prepare and deploy an in-app notice before the notice period begins. This requires a separate release. Verify that affected users can see it and export their data. Defer the shutdown or inactivity deletion if notice cannot be provided. No automated scheduler sends warnings or deletes inactive accounts.

Prefer self-service deletion in Settings. If that is unavailable, verify ownership and obtain separate explicit authorization for manual deletion. Rehearse the current [account deletion logic](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts) on isolated synthetic accounts. Use one reviewed D1 batch scoped to the verified account ID. Resolve related records inside the database and report only affected row counts. Check the following when reviewing the batch.

- Remove account-bound `mail_jobs` and registration and reset jobs for the address. Check `email_challenges`, `identity_approvals` and `browser_sessions` and `auth_requests` by owner and link target.
- Delete `events` before `user_daily_summaries` and `calendar_months` because triggers update those rows. Include `user_rubrics`, `shortcut_leases` and `shortcut_tokens`.
- Remove `oauth_tokens` by grant ID before `oauth_grants`. Include `oauth_codes` and legacy `mcp_tokens`.
- Remove `account_emails` and `linked_accounts` through the normal triggers. Verify matching `scoring_work` rows have no remaining payload, sender or owner. Delete turns by owner before removing threads. Verify that their operation receipts cascade and no introductions or usage rows remain.
- Delete the `users` row last and confirm the account’s `expired_shortcut_keys` were cleared. Verify isolation and cascades with synthetic accounts in tests.

## Messenger and calendar migrations 0032–0034

This section documents the [historical 0031 upgrade](#legacy-installations). The old Worker is incompatible with the current schema.

Migrations 0032 and 0034 rebuild the daily usage table to accept additional channels. Both retain the existing columns, counters and channel values. The Worker serving schema 0031 remains compatible after each migration, so keep requests, queues and scheduled jobs running. Migration 0033 adds nullable calendar preferences. Weeks still start on Monday after the upgrade. The browser supplies the initial date and time formats. Users can choose Sunday in Settings, which changes the dates included in weekly totals.

For a separate upgrade from this generation, rehearse on synthetic fixtures and check the counters for each channel. Keep a Worker compatible with all new channel values, the Discord Durable Object export and its binding when rolling back code. Only in emergency recovery with incompatible consumers, [isolate affected messaging channels and let active Discord chats expire](#recovery-with-incompatible-writers). Let the current Worker drain `scoring_work`. Older consumers cannot handle negative delivery IDs. Do not replay old table definitions over new data.

After a rollback, open `/?reset-sw=1` to load the shell that matches the Worker. A cached client that requests Sunday weeks can otherwise show incorrect totals at month boundaries against a Monday-only Worker. After an upgrade, use the same reset if an older tab cannot display a WhatsApp or Discord confirmation.
