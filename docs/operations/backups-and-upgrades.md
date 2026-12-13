---
title: Backups and Upgrades
description: Manual D1 backup and restore verification, schema upgrade discipline, migration 0018 write-pause procedure, and manual operator workflows.
---

Daymerit does **not** include automated backup schedules, automated maintenance mode, or automated shutdown/inactivity notices. Every operator procedure below is manual (users can export Markdown ZIP archives and permanently delete their own accounts from Settings).

For a release, use the [production checklist](../deployment/production.md) to decide when to confirm `backup_ready`. If the run has already stopped, [inspect migration and Worker state](../deployment/recovery.md#after-migrations-started) before restoring anything.

## Manual D1 Backups

Set `WORKER_NAME` and any `DATABASE_NAME` override to the verified production values. Before any production migration, secret change, or destructive maintenance, export a fresh SQL backup of your remote D1 database into a **private local directory excluded from published source** (for example `.private-backups/`, which is ignored by Git and rejected by `npm run scan:publication`):

```bash
mkdir -p .private-backups
chmod 700 .private-backups
umask 077
npx wrangler d1 export "${DATABASE_NAME:-${WORKER_NAME:?Set WORKER_NAME}}" --remote --output=".private-backups/daymerit-$(date -u +%Y%m%dT%H%M%SZ).sql"
```

Keep a secure copy of your deployment secrets (especially `PASSWORD_PEPPER`) separately from the database export. Without the original `PASSWORD_PEPPER`, restored `account_emails.password_hash` values cannot verify logins until users complete password recovery.

> Never commit backup SQL files or place them under `dist/` or `public/`. Confirm backups stay ignored and verify with `npm run scan:publication` before pushing repository changes.

## Verifying a Backup with an Isolated Restore

A backup that has never been restored is unverified. Test exports against a clean local SQLite database (or a throwaway staging D1 database) before running risky production upgrades:

```bash
umask 077
sqlite3 -bail .private-backups/restore-check.sqlite < .private-backups/daymerit-YYYYMMDDTHHMMSSZ.sql
sqlite3 -bail .private-backups/restore-check.sqlite "PRAGMA integrity_check;"
sqlite3 -bail .private-backups/restore-check.sqlite "SELECT count(*) FROM users; SELECT count(*) FROM events;"
rm -f .private-backups/restore-check.sqlite
```

When testing an upcoming schema migration locally, apply the new SQL migration file to that restored scratch copy and verify `PRAGMA integrity_check`, row counts, triggers, and summary rollup totals (`user_daily_summaries` and `user_monthly_summaries` matching `events`) before touching production.

## Forward-Only Migration Policy

- Never edit an already-applied migration in [migrations/](https://github.com/werreour/daymerit/tree/main/migrations). Always add a new numbered forward migration.
- Check whether the migration is backward-compatible with the currently deployed Worker before starting a release.
- [GitHub Deploy](../deployment/github-actions.md) and [local deployment](../deployment/local-release.md) use the same [publisher](https://github.com/werreour/daymerit/blob/main/scripts/release/publish.ts). It applies remote D1 migrations **before** uploading the Worker. Operators must arrange backups and any write pause.
- When production has pending migrations, the helper stops unless you selected `backup_ready` at dispatch or supplied `BACKUP_READY=true` for local deployment. Set it only after verifying the backup, compatibility and any required write pause. The helper relies on your confirmation and cannot check whether traffic has stopped.

### Plan the write pause

Rehearse the maintenance window before dispatch. Stop incoming writes and drain existing work. Account for queue consumers, scheduled jobs and local processes as well as browser, MCP, Shortcuts and Telegram requests. Keep pending Telegram updates for production.

The publisher needs to fetch `/version.json` and send three non-mutating probes to `POST /webhook`. It expects HTTP 403 for a missing or incorrect webhook secret and HTTP 400 for an authenticated invalid payload. A blanket maintenance page or a block on all webhook requests will fail verification after upload. Keep the pause independent of webhook registration. If you operate a reverse proxy that can inspect request bodies, one option is to forward the publisher's empty object and JSON `null` probes to the Worker for normal validation and temporarily return HTTP 503 for real updates. Daymerit does not provision this proxy. Verify that your ingress supports the required controls and rehearse the pause before scheduling the upgrade. Keep it short. [Telegram limits delivery retries](https://core.telegram.org/bots/api#setwebhook), so a long outage can lose updates.

**Deploy registers the webhook again.** Removing it in Telegram alone can allow delivery to resume before you have finished verification. Keep the maintenance rule in place until the database and Worker are ready. Verify the [last completed phase](../deployment/recovery.md#after-migrations-started) before restoring traffic.

## Upgrading Across Migration `0018`

Migration [0018_tenant_event_pk_and_order_indexes.sql](https://github.com/werreour/daymerit/blob/main/migrations/0018_tenant_event_pk_and_order_indexes.sql) rebuilds the `events` table in place to change its primary key from `PRIMARY KEY (id)` to `PRIMARY KEY (user_id, id)` and recreates all `events` indexes and revision/summary triggers.

### Why a Write Pause Is Required

Older Worker versions execute `INSERT INTO events ... ON CONFLICT(id) DO NOTHING`. After migration `0018` changes the primary key to `(user_id, id)`, SQLite rejects `ON CONFLICT(id)` because `(id)` is no longer a unique constraint. Conversely, new Worker code using `ON CONFLICT(user_id, id)` fails against a pre-`0018` schema.

Because `scripts/release/deploy.ts` does **not** establish a maintenance window, follow this manual sequence when upgrading an existing pre-`0018` production database:

1. **Rehearse the upgrade** with an isolated backup restore, the migration, and the compatible Worker build.
2. **Pause every writer** at the production ingress: browser APIs, MCP, Telegram webhook, and any local polling processes. Pausing only Telegram is insufficient. Preserve pending Telegram updates; do not use `drop_pending_updates`. Drain in-flight requests and bot operations before continuing.
3. **Take and verify a fresh remote D1 backup** inside the write pause.
4. **Apply the migrations and deploy the compatible Worker** while traffic remains paused. The Deploy workflow performs both operations during **publish**.
5. **Verify before restoring traffic**: inspect migration status, database integrity, event counts, summaries, revisions, and the deployed Worker version. If verification fails, keep writes paused and restore the matching database and Worker from the verified backup/release.
6. **Restore traffic and verify** calendar reads, a disposable event mutation, and authenticated Telegram delivery. Deploy registers the webhook. Use the [production webhook helper](../deployment/local-release.md#finish-production-webhook-registration) only if registration still needs to finish.

## Upgrading Across Migration `0019`

Migration [0019_point_targets.sql](https://github.com/werreour/daymerit/blob/main/migrations/0019_point_targets.sql) is strictly additive: it creates the `user_targets` table with `ON DELETE CASCADE` to `users(id)` and **no backfill**, and does not rebuild existing tables. Accounts without a row read the default `20/day` (`usesDefaultTarget: true`), so `0019` does not require the table-rebuild write pause required for `0018` (take a normal remote D1 backup before production upgrades).

## Upgrading Across Migration `0020`

Migration [0020_email_change_challenge.sql](https://github.com/werreour/daymerit/blob/main/migrations/0020_email_change_challenge.sql) rebuilds `email_challenges` in place to expand `CHECK(purpose IN ('register','verify','attach','reset','change_email'))`—preserving all existing rows, columns, defaults, and both existing indexes (`email_challenges_expiry` and `email_challenges_user_active`)—and adds four indexes (`email_challenges_email`, `email_challenges_user`, `oauth_tokens_grant`, and `bot_operations_user`) so account deletion and email removal avoid full-table scans. Apply `0020_email_change_challenge.sql` **before** deploying the new Worker (otherwise `change_email` inserts violate the older `CHECK` constraint). The previous Worker build remains compatible after `0020` is applied, and the rebuild and index creation are quick and do not require a write pause (take a normal remote D1 backup before production upgrades).

## Upgrading Across Migration `0021`

Migration [0021_shortcut_tokens.sql](https://github.com/werreour/daymerit/blob/main/migrations/0021_shortcut_tokens.sql) is strictly additive: it creates the `shortcut_tokens` table (`user_id` PK with `ON DELETE CASCADE` to `users(id)`, unique `token_hash`, `created_at`, nullable `last_used_at`) with **no backfill** and no table rebuild. Apply `0021_shortcut_tokens.sql` **before** deploying the new Worker because `profileForUser()` queries `shortcut_tokens` in its batched profile read. The previous Worker build remains compatible after `0021` is applied, and no write pause is required (take a normal remote D1 backup before production upgrades).

## Upgrading across migrations 0022–0026

These [migrations](../architecture/storage-and-schema.md#migrations-0022-and-0023-for-account-identity) require a coordinated cutover. Verify the backup and rehearse a restore. Provision both queues and their dead-letter queues in the correct environment. [Pause writes](#plan-the-write-pause), including webhook traffic, and drain old work before applying migrations. All browser sessions and pending logins will be invalidated. Pending email changes must restart. Resume traffic only after verifying the matching Worker, bindings and generation. An older Worker lacks the new approval checks. For rollback, keep writes paused and restore the compatible database and Worker together.

Monitor the daily 03:00 UTC handler, queue backlog and dead letters. Cleanup saturation logs indicate that eligible rows remain for later passes. Keep any preview restore isolated from production. Preview deployment intentionally clears application rows and changes the generation after verification.

## Routine Operator Procedures (Manual)

- **User data export**: Users can self-serve Markdown ZIP downloads (`README.md`, `account.md` including point target settings, `scoring-guide.md`, `days/*.md`) from **Settings → Your data** ([src/client/settings/data-export.ts](https://github.com/werreour/daymerit/blob/main/src/client/settings/data-export.ts)). Bot conversation history (`bot_threads`, `bot_turns`, `bot_operations`) and security/session records are intentionally excluded from the browser download.
- **Account deletion** requires recent authentication and the localized confirmation phrase in Settings. One D1 batch removes account data and pending mail, including Shortcuts credentials and bot operations. Cascades and triggers clear related approvals and cancel queued scoring. A final deletion notice can survive without an account reference for up to 48 hours. See [account management](../architecture/auth-and-accounts.md).
- **Advance shutdown or inactivity notices**: Notice delivery before a planned shutdown or inactivity cleanup is a manual operator workflow using the account's available email or Telegram contact; no automated scheduler sends inactivity warnings or deletes inactive accounts.

For manual deletion, verify the requester’s ownership first. Rehearse the current [account deletion logic](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts) in an isolated restore. Record the account ID, email, linked Telegram ID and grant IDs before removing relationships. Check the following data in the same transaction.

- Remove account-bound `mail_jobs` and registration and reset jobs for the address. Check `email_challenges`, `identity_approvals` and active and pending `browser_sessions` by owner and link target. Preserve only the intended final deletion notice.
- Delete `events` before `user_revisions`, `user_daily_summaries` and `user_monthly_summaries` because triggers update those rows. Include `user_rubrics`, `user_targets` and `shortcut_tokens`.
- Remove `oauth_tokens` by grant ID before `oauth_grants`. Include `oauth_codes` and legacy `mcp_tokens`.
- Remove `account_emails` and `linked_accounts` through the normal triggers. Verify matching `scoring_work` rows have no remaining payload, sender or owner. Remove `bot_operations` by the `userId` in their arguments, then `bot_turns` and `bot_threads`.
- Delete the `users` row last and confirm the account’s `expired_shortcut_keys` were cleared. Verify the result against the restore, including isolation of other accounts.
