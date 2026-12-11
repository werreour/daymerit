---
title: Backups and Upgrades
description: Manual D1 backup and restore verification, schema upgrade discipline, migration 0018 write-pause procedure, and manual operator workflows.
---

Daymerit does **not** include automated backup schedules, automated maintenance mode, or automated shutdown/inactivity notices. Every operator procedure below is manual (users can export Markdown ZIP archives and permanently delete their own accounts from Settings).

## Manual D1 Backups

Before any production migration, secret change, or destructive maintenance, export a fresh SQL backup of your remote D1 database into a **private local directory excluded from published source** (for example `.private-backups/`, which is ignored by Git and rejected by `npm run scan:publication`):

```bash
mkdir -p .private-backups
chmod 700 .private-backups
umask 077
npx wrangler d1 export DB --remote --output=".private-backups/daymerit-$(date -u +%Y%m%dT%H%M%SZ).sql"
```

Keep a secure copy of your `.env.production` secrets (especially `PASSWORD_PEPPER`) separately from the database export. Without the original `PASSWORD_PEPPER`, restored `account_emails.password_hash` values cannot verify logins until users complete password recovery.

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
- Check whether the migration is backward-compatible with the currently deployed Worker before running `npx wrangler d1 migrations apply DB --remote`.
- Remember that `npm run deploy` ([scripts/release/deploy.ts](https://github.com/werreour/daymerit/blob/main/scripts/release/deploy.ts)) runs `wrangler d1 migrations apply DB --remote` **before** `wrangler deploy`, and it **does not** take a backup or pause writes automatically.

## Upgrading Across Migration `0018`

Migration [0018_tenant_event_pk_and_order_indexes.sql](https://github.com/werreour/daymerit/blob/main/migrations/0018_tenant_event_pk_and_order_indexes.sql) rebuilds the `events` table in place to change its primary key from `PRIMARY KEY (id)` to `PRIMARY KEY (user_id, id)` and recreates all `events` indexes and revision/summary triggers.

### Why a Write Pause Is Required

Older Worker versions execute `INSERT INTO events ... ON CONFLICT(id) DO NOTHING`. After migration `0018` changes the primary key to `(user_id, id)`, SQLite rejects `ON CONFLICT(id)` because `(id)` is no longer a unique constraint. Conversely, new Worker code using `ON CONFLICT(user_id, id)` fails against a pre-`0018` schema.

Because `scripts/release/deploy.ts` does **not** establish a maintenance window, follow this manual sequence when upgrading an existing pre-`0018` production database:

1. **Rehearse the upgrade** with an isolated backup restore, the migration, and the compatible Worker build.
2. **Pause every writer** at the production ingress: browser APIs, MCP, Telegram webhook, and any local polling processes. Pausing only Telegram is insufficient. Preserve pending Telegram updates; do not use `drop_pending_updates`. Drain in-flight requests and bot operations before continuing.
3. **Take and verify a fresh remote D1 backup** inside the write pause.
4. **Apply the migrations and deploy the compatible Worker** while traffic remains paused. `npm run deploy` performs these two operations but does not manage the pause.
5. **Verify before restoring traffic**: inspect migration status, database integrity, event counts, summaries, revisions, and the deployed Worker version. If verification fails, keep writes paused and restore the matching database and Worker from the verified backup/release.
6. **Restore traffic and verify** calendar reads, a disposable event mutation, and authenticated Telegram delivery. Run `npm run webhook:setup` only if webhook configuration changed.

## Upgrading Across Migration `0019`

Migration [0019_point_targets.sql](https://github.com/werreour/daymerit/blob/main/migrations/0019_point_targets.sql) is strictly additive: it creates the `user_targets` table with `ON DELETE CASCADE` to `users(id)` and **no backfill**, and does not rebuild existing tables. Accounts without a row read the default `20/day` (`usesDefaultTarget: true`), so `0019` does not require the table-rebuild write pause required for `0018` (take a normal remote D1 backup before production upgrades).

## Upgrading Across Migration `0020`

Migration [0020_email_change_challenge.sql](https://github.com/werreour/daymerit/blob/main/migrations/0020_email_change_challenge.sql) rebuilds `email_challenges` in place to expand `CHECK(purpose IN ('register','verify','attach','reset','change_email'))`—preserving all existing rows, columns, defaults, and both existing indexes (`email_challenges_expiry` and `email_challenges_user_active`)—and adds four indexes (`email_challenges_email`, `email_challenges_user`, `oauth_tokens_grant`, and `bot_operations_user`) so account deletion and email removal avoid full-table scans. Apply `0020_email_change_challenge.sql` **before** deploying the new Worker (otherwise `change_email` inserts violate the older `CHECK` constraint). The previous Worker build remains compatible after `0020` is applied, and the rebuild and index creation are quick and do not require a write pause (take a normal remote D1 backup before production upgrades).

## Upgrading Across Migration `0021`

Migration [0021_shortcut_tokens.sql](https://github.com/werreour/daymerit/blob/main/migrations/0021_shortcut_tokens.sql) is strictly additive: it creates the `shortcut_tokens` table (`user_id` PK with `ON DELETE CASCADE` to `users(id)`, unique `token_hash`, `created_at`, nullable `last_used_at`) with **no backfill** and no table rebuild. Apply `0021_shortcut_tokens.sql` **before** deploying the new Worker because `profileForUser()` queries `shortcut_tokens` in its batched profile read. The previous Worker build remains compatible after `0021` is applied, and no write pause is required (take a normal remote D1 backup before production upgrades).

## Routine Operator Procedures (Manual)

- **User data export**: Users can self-serve Markdown ZIP downloads (`README.md`, `account.md` including point target settings, `scoring-guide.md`, `days/*.md`) from **Settings → Your data** ([src/client/settings/data-export.ts](https://github.com/werreour/daymerit/blob/main/src/client/settings/data-export.ts)). Bot conversation history (`bot_threads`, `bot_turns`, `bot_operations`) and security/session records are intentionally excluded from the browser download.
- **Account deletion**: Signed-in users can permanently delete their own accounts from **Settings** (`DELETE /api/account`, requiring a recent session and the localized confirmation phrase), which atomically purges all 19 tenant-scoped tables (including `shortcut_tokens` and `bot_operations` via `json_extract(arguments, '$.userId')`) in a single D1 batch (`deleteAccount()` in [src/server/models/users.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts)). Signing out, removing an email, or disconnecting Telegram does **not** delete an account. If an operator must fulfill a manual deletion request (for example, when an owner has lost access), verify ownership first and delete the account's rows across all active tables (`users`, `user_targets`, `shortcut_tokens`, `account_emails`, `linked_accounts`, `browser_sessions`, `email_challenges`, `events`, `user_rubrics`, `user_revisions`, `user_daily_summaries`, `user_monthly_summaries`, `oauth_codes`, `oauth_grants`, `oauth_tokens`, `bot_turns`, `bot_threads`, and any related `bot_operations`/`mcp_tokens`).
- **Advance shutdown or inactivity notices**: Notice delivery before a planned shutdown or inactivity cleanup is a manual operator workflow using the account's available email or Telegram contact; no automated scheduler sends inactivity warnings or deletes inactive accounts.

For manual deletion, preserve referential and trigger order: remove `oauth_tokens` by the account's grant IDs before removing `oauth_grants`; remove `events` before revisions and summaries, because event-delete triggers recreate rollup/revision rows. Browser-session ownership can appear in `user_id`, `target_user_id`, or `telegram_user_id`; operation receipts encode `userId` inside their `arguments` JSON. Inspect those relationships in an isolated restore and verify no account-owned rows remain before completing a deletion. A blind `DELETE ... WHERE user_id = ...` across all tables is incorrect.
