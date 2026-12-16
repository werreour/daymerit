---
title: Storage and Schema
description: Cloudflare D1 schema, Drizzle models, rollup and revision triggers, keyset pagination, and migrations 0018–0034.
---

Daymerit stores account records in a Cloudflare D1 (SQLite) database bound as `DB`. Schema evolution is defined by the ordered SQL files in [migrations/](https://github.com/werreour/daymerit/tree/main/migrations) (`0001_events.sql` through `0034_discord.sql`). The SQL files are authoritative. Some tables, including `scoring_work`, `expired_shortcut_keys` and `preview_release`, use direct SQL. Other tables have Drizzle definitions in [src/server/models/orm/schema.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/orm/schema.ts).

## Core Tables

### Accounts, Sessions, and Auth

| Table                    | Primary Key                                             | Purpose                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                  | `id`                                                    | Canonical account ID (numeric Telegram ID or `acct_<uuid>`), UI `language` (default `'en'`), nullable `theme`, nullable IANA `time_zone`, `calendar_format` JSON and `voice_language`, `created_at`, internal `service` flag and `terms_accepted` (0/1). |
| `account_emails`         | `user_id` (`email` unique)                              | Email login credentials: peppered `password_hash`, `salt`, `verified_at`, `password_scheme` (`'pbkdf2-hmac-v1'` or `'legacy-scrypt'`).                                                                                                                   |
| `whatsapp_messages`      | Shared delivery sequence                                | Deduplicates WhatsApp and Discord deliveries.                                                                                                                                                                                                            |
| `whatsapp_introductions` | Account                                                 | WhatsApp introduction and pending confirmation.                                                                                                                                                                                                          |
| `discord_introductions`  | Account                                                 | Discord introduction and pending confirmation.                                                                                                                                                                                                           |
| `linked_accounts`        | `(provider, provider_id)` + `UNIQUE(user_id, provider)` | Maps Telegram IDs and hashed WhatsApp and Discord identities to `users.id`.                                                                                                                                                                              |
| `browser_sessions`       | `cookie_hash` (`request_hash` unique)                   | Pending, approved, or denied browser login and Telegram link sessions with `purpose` (`'login'`, `'link'`, `'reauth'`, `'unlink'`), `auth_method`, `pending_until`, `expires_at`, and client metadata.                                                   |
| `email_challenges`       | `hash`                                                  | Single-use hashed verification/attach/reset/`change_email` tokens with `purpose`, `expires_at`, `used_at`, and `password_salt`.                                                                                                                          |
| `shortcut_tokens`        | `user_id` (`ON DELETE CASCADE`, `token_hash` unique)    | One hashed personal Apple Shortcuts & Siri bearer token per account (`created_at`, nullable `last_used_at`). Added in `migrations/0021_shortcut_tokens.sql`.                                                                                             |
| `identity_approvals`     | `id`                                                    | Current email approval, bound to the session, account and target with a ten-minute expiry and a failed-attempt counter.                                                                                                                                  |
| `mail_jobs`              | `id`                                                    | Queue work and pending notification envelopes with bounded claims and expiry. Queue payloads carry only ID and generation.                                                                                                                               |
| `local_email_preview`    | `id`                                                    | Development-only outbox table (capped at 20 rows when `EMAIL_PREVIEW=true` on localhost).                                                                                                                                                                |

### Calendar Data and Materialized Rollups

| Table                    | Primary Key                          | Purpose                                                                                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events`                 | `(user_id, id)`                      | User activities: `date` (`YYYY-MM-DD`), `time` (`HH:MM`), `title`, signed `points` (`CHECK (points BETWEEN -999 AND 999)`), `context`, `description`, optimistic `version`, timestamps.                                                                                    |
| `user_rubrics`           | `user_id`                            | Scoring guide JSON (`document`), optimistic `version`, `updated_at`. New guides start blank (`notes: ""`, `rules: []`) and follow the account's preferred language when populated; existing guides preserve their current language unless explicitly instructed otherwise. |
| `user_targets`           | `user_id` (`ON DELETE CASCADE`)      | Optional explicit point target (`period` in `'day'` \| `'week'` \| `'month'`, `points` `REAL` `0.01..100000`). Added in `migrations/0019_point_targets.sql` with no backfill; absent rows default to `20/day` (`usesDefaultTarget: true`).                                 |
| `user_revisions`         | `user_id`                            | Monotonic per-user event revision counter (`version`) used for snapshot consistency and `ETag` tags.                                                                                                                                                                       |
| `user_daily_summaries`   | `(user_id, date)` (`WITHOUT ROWID`)  | Materialized daily `points` sum and `count > 0` maintained by SQLite triggers.                                                                                                                                                                                             |
| `user_monthly_summaries` | `(user_id, month)` (`WITHOUT ROWID`) | Materialized monthly `points` sum and `count > 0` (`month` = `YYYY-MM`) powering month overview and month picker.                                                                                                                                                          |

### OAuth, Rate Limits, and Telegram Bot

| Table                    | Primary Key                                                                                                       | Purpose                                                                                                                                                                                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oauth_clients`          | `id`                                                                                                              | Dynamically registered public OAuth clients (`name`, `redirect_uris` JSON).                                                                                                                                                                                                         |
| `oauth_codes`            | `hash`                                                                                                            | Single-use PKCE authorization codes (`used`, `expires_at`, `scope`, `resource`).                                                                                                                                                                                                    |
| `oauth_grants`           | `id`                                                                                                              | Active/revoked assistant grants per user (`revoked`, `scope`, `resource`, `created_at`).                                                                                                                                                                                            |
| `oauth_tokens`           | `hash`                                                                                                            | Hashed `access` and `refresh` tokens referencing `grant_id`, `used`, `expires_at`.                                                                                                                                                                                                  |
| `request_limits`         | `key`                                                                                                             | Hashed D1 fixed-window rate-limit counters (`count`, `reset_at`) plus the unhashed per-user Apple Shortcuts concurrency lease `shortcut-inflight:<userId>` (`count = 1`, `reset_at = now + 95`, acquired via conditional upsert `WHERE reset_at <= now` and deleted on completion). |
| `telegram_deliveries`    | `update_id`                                                                                                       | Webhook delivery leases (`status`: `processing`/`done`/`failed`, `attempts`, `lease_until`, `rate_admitted`, `updated_at`).                                                                                                                                                         |
| `scoring_work`           | `sequence`                                                                                                        | Ordered work with a unique Telegram update ID, deployment generation, sender, account, pending payload, recovery time and completion time. Pending audio updates can contain a Telegram file ID and caption. The audio bytes are never stored.                                      |
| `expired_shortcut_keys`  | `id`                                                                                                              | Account-scoped keyed turn digest that prevents an expired replay from repeating a write.                                                                                                                                                                                            |
| `preview_release`        | `id` (always 1)                                                                                                   | Active preview generation, set by the verified deployment reset.                                                                                                                                                                                                                    |
| `telegram_introductions` | `user_id`                                                                                                         | First request and answer IDs plus the decision. No message content.                                                                                                                                                                                                                 |
| `bot_threads`            | `id`                                                                                                              | Per-user/chat conversation threads with English `summary` and `language` (Telegram chat ID or `shortcut:<userId>`).                                                                                                                                                                 |
| `bot_turns`              | `id` (`telegram-<update_id>`, `whatsapp-<sequence>`, `discord-<sequence>`, `shortcut-<32hex>`, `shortcut-<uuid>`) | Checkpointed model `state` JSON, `routing`, `reply`, `delivered`, and `memory_saved` flags. The retention clock starts at `completed_at` for settled turns.                                                                                                                         |
| `bot_operations`         | `id` (`SHA-256(turnId:callId)`)                                                                                   | Durable idempotency receipts storing serialized `arguments` and `result`. New receipts reference the turn through `turn_id`.                                                                                                                                                        |

Legacy tables `scoring_rubric` (migration `0003`), `event_revision` (migration `0007`), `mcp_tokens` (migration `0008`), `auth_attempts` (migration `0009`), and `migration_state` (migration `0008`) remain in the schema for historical compatibility; `linking.ts` still checks `mcp_tokens` before deleting an empty orphan user during account adoption.

## Triggers and Atomic Consistency

SQLite triggers keep calendar metadata synchronized inside the same transaction as every `events` write ([migrations/0018_tenant_event_pk_and_order_indexes.sql](https://github.com/werreour/daymerit/blob/main/migrations/0018_tenant_event_pk_and_order_indexes.sql)):

- **Revision triggers** (`events_revision_insert`, `events_revision_update`, `events_revision_delete`): Increment `user_revisions.version` on every insert, update, or delete (and on both old and new `user_id` if an event changes owner).
- **Rollup triggers** (`events_summary_insert`, `events_summary_delete`, `events_daily_summary_update_points`, `events_daily_summary_update_move`, `events_monthly_summary_update_points`, `events_monthly_summary_update_move`): Maintain `user_daily_summaries` and `user_monthly_summaries` incrementally, deleting rollup rows automatically when `count` drops to zero.
- `invalidate_email_approvals_after_change` and `invalidate_email_approvals_after_removal` invalidate pending approvals and account mail and clear registration and reset jobs for the former address.
- `cancel_unlinked_scoring` and `cancel_moved_scoring` clear the payload and identity of outstanding work tied to the old Telegram link. `abandoned_scoring` fails any still-processing delivery when its work ends.
- `delivered_turn_expiry` and `failed_turn_expiry` timestamp settled turns. `expire_turn_receipts` deletes linked receipts when a turn is removed and retains keyed Shortcuts replay markers. `remove_expired_keys` clears the markers on account deletion.
- **Link protection trigger** (`protect_telegram_link` in migration `0009`, recreated in `0022`): Aborts approving a `browser_sessions` link row if `telegram_user_id` is already linked to a different `user_id`.

## Keyset Pagination and Indexed Query Plans

Daymerit forbids offset pagination (`offset` query parameters return `400`) and full-history scans. Every list query uses a covering or ordered index with an opaque base64url cursor ([src/shared/cursor.ts](https://github.com/werreour/daymerit/blob/main/src/shared/cursor.ts)):

- **Events** (`events_user_date_time_id` on `(user_id, date DESC, time DESC, id DESC)`): [src/server/models/events-query.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/events-query.ts) builds row-value predicates `(date, time, id) < (?, ?, ?)` and reads `user_revisions` + `events` in **one D1 batch** so callers detect concurrent changes via `snapshot` (`409` on mismatch).
- **OAuth connections** (`oauth_grants_user_revoked_created_id` on `(user_id, revoked, created_at DESC, id DESC)`): Keyset-paginated by `(created_at, id)` and also serves the `LIMIT 1` `hasMcpConnection` existence check in `profileForUser()` as a covering index scan.
- **Bot threads** (`bot_threads_user_chat_order` on `(user_id, chat_id, updated_at DESC, id DESC)`): `readLatestRecentThread` reads the single latest thread updated within the last 24 hours (`LIMIT 1`, range on `updated_at` against `datetime('now', '-1 day')`, matching the `CURRENT_TIMESTAMP` format) without temp B-tree sorting.
- **Bounded expiry cleanup**: Expired `browser_sessions`, `oauth_tokens`, `oauth_codes`, `request_limits`, `email_challenges`, and 30-day-old settled `telegram_deliveries` are pruned in batches of `100`. Email-challenge and Telegram-link creation prune on every call; other cleanup paths are probabilistic. The daily 03:00 UTC job also retires stale scoring work and prunes eligible bot history in batches of up to 100 after 14 days. The five-minute recovery job removes up to 500 expired mail jobs and 500 expired approvals per sweep. Cleanup uses dedicated expiry indexes (`email_challenges_expiry`, `request_limits_expiry`, `oauth_tokens_expiry`, `oauth_codes_expiry`, `browser_sessions_pending`, `browser_sessions_expiry`, `telegram_deliveries_settled_expiry`).

## Drizzle vs Explicit SQL

Ordinary CRUD and queries use Drizzle ORM (`database(env)` in [src/server/models/orm/client.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/orm/client.ts)). Explicit SQL via `prepareSql()` is used where SQLite semantics require it:

- `INSERT ... SELECT ... WHERE changes() > 0` inside atomic `env.DB.batch([...])` transactions (OAuth token issuance, idempotent `bot_operations` receipts).
- Materialized CTEs in `reserveD1Limits()` so multi-window rate limits either reserve all sibling keys together or none.
- `INSERT INTO events ... SELECT ... FROM users WHERE id = ? ON CONFLICT(user_id, id) DO NOTHING RETURNING *` to gate writes on an existing user row. (Fenced `user_targets` upserts in `src/server/models/targets.ts` are built with Drizzle `insert().select(...).onConflictDoUpdate()` and passed through `prepareSql()` when batched with `bot_operations`.)

## Migration `0018` Compatibility Warning

Migration [0018_tenant_event_pk_and_order_indexes.sql](https://github.com/werreour/daymerit/blob/main/migrations/0018_tenant_event_pk_and_order_indexes.sql) rebuilds the `events` table in place to change its primary key from `(id)` to `(user_id, id)` and recreates all indexes and triggers.

Because SQLite requires `ON CONFLICT(...)` targets to match an existing unique constraint or primary key, **older Worker builds that write `ON CONFLICT(id)` are incompatible with a database after migration `0018`** (and newer builds using `ON CONFLICT(user_id, id)` require `0018` to be applied). Upgrading a production instance across `0018` requires a D1 Time Travel check, synthetic rehearsal and brief write pause. See [D1 recovery and upgrades](../operations/backups-and-upgrades.md).

## Migration `0019` (`user_targets`, Additive)

Migration [0019_point_targets.sql](https://github.com/werreour/daymerit/blob/main/migrations/0019_point_targets.sql) is strictly additive: it creates `user_targets` with `ON DELETE CASCADE` to `users(id)` and `CHECK` constraints on `period` and `points`, with **no backfill**. Existing accounts without a `user_targets` row read the default `20/day` (`usesDefaultTarget: true`) until an explicit target is saved. Presence of a `user_targets` row also marks an account non-empty and prevents empty-account adoption during Telegram linking.

## Migration `0020` (`email_challenges`, In-Place Rebuild and Lifecycle Indexes)

Migration [0020_email_change_challenge.sql](https://github.com/werreour/daymerit/blob/main/migrations/0020_email_change_challenge.sql) rebuilds `email_challenges` in place to expand `CHECK(purpose IN ('register','verify','attach','reset','change_email'))` for verified email changes. It copies all existing rows verbatim without changing columns or defaults, preserves `email_challenges_expiry` and `email_challenges_user_active`, and adds four indexes so email removal and account deletion stay bounded without full-table scans: `email_challenges_email`, `email_challenges_user`, `oauth_tokens_grant`, and `bot_operations_user` (expression index on `json_extract(arguments, '$.userId')`).

## Migration `0021` (`shortcut_tokens`, Additive)

Migration [0021_shortcut_tokens.sql](https://github.com/werreour/daymerit/blob/main/migrations/0021_shortcut_tokens.sql) is strictly additive: it creates `shortcut_tokens` with `user_id` as primary key (`REFERENCES users(id) ON DELETE CASCADE`), unique `token_hash`, `created_at`, and nullable `last_used_at`, with **no backfill** and no table rebuild. `profileForUser()` batches five reads in one D1 round trip—four primary-key lookups (`account_emails`, `linked_accounts`, `user_targets`, and `shortcut_tokens`) plus a `LIMIT 1` existence check on `oauth_grants` (`user_id = ? AND revoked = 0`) served by the existing covering index `oauth_grants_user_revoked_created_id` (requiring no new migration). Migration `0021` must be applied before deploying the updated Worker.

## Atomic Account Purge (`deleteAccount`)

Self-service account deletion (`deleteAccount()` in [src/server/models/users.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts)) executes a single `env.DB.batch` removing all rows owned by the account across tenant-scoped tables: `events` first (before `user_daily_summaries`, `user_monthly_summaries`, and `user_revisions` so event-delete triggers cannot recreate rollup or revision rows), followed by `user_rubrics`, `user_targets`, `shortcut_tokens`, `oauth_tokens`, `oauth_grants`, `oauth_codes`, `mcp_tokens`, `email_challenges`, `browser_sessions`, `account_emails`, `linked_accounts`, `bot_operations` (matched via `json_extract(arguments, '$.userId')`), `bot_turns`, `bot_threads`, and `users`.

The same batch creates a localized delivery record for the former email address when one exists. Account-bound approvals and pending messages are removed. A notification retains its own minimal delivery envelope without an account reference.

## Migrations `0022` and `0023` for account identity

Migration `0022_session_ownership.sql` recreates `browser_sessions` empty. All browsers must sign in again, including browsers awaiting Telegram confirmation. The replacement table requires an existing owner and approval timestamp for approved rows. Owner deletion cascades to sessions. Indexes and the link-protection trigger are restored. Calendars, guides and account records are preserved.

Migration `0023_identity_approvals_and_mail.sql` introduces the approval and outbox tables, records the source address of email changes and invalidates outstanding single-address change links. Email changes and removals retire approvals and stale queued delivery requests. Deploy the matching Worker and queue bindings together during a write pause, after checking Time Travel metadata and rehearsing with synthetic fixtures. Earlier Workers can bypass the new confirmation protocol.

## Migrations `0024` through `0026` for delivery, preview and retention

Migration `0024_scoring_work_and_retention.sql` adds ordered scoring work, cancellation triggers, completion times, indexed cleanup and replay markers. Already delivered turns start their 14-day retention period at migration time. See [delivery and retention](telegram-and-ai.md#delivery-and-retention).

Migration `0025_preview_release.sql` creates the active generation marker. Preview consumers compare it with both the worker configuration and queue envelope. Production ignores the marker.

Migration `0026_abandoned_shortcuts.sql` indexes incomplete Shortcuts turns by creation time and extends the receipt cleanup trigger. Deleting a keyed turn retains an account-bound replay marker even if the request failed after committing a write. Install this migration before deploying the Worker that reads the new index.

## Migration `0027` for appearance

`0027_user_theme.sql` adds a nullable `users.theme` column. Existing accounts start with `NULL` and can use a local browser preference. An explicit `system` choice tells every device to follow its own system appearance. The other allowed values are `light` and `dark`. GitHub Deploy applies the migration before publishing the Worker. Session, Telegram and Shortcuts account lookups also select this column. If authorized recovery returns D1 to a point before 0027, keep traffic paused until the running Worker and schema are compatible. The previous Worker can ignore the new column. This migration alone requires no session reset or write pause.

## Migration `0028` for usage and campaign counters

Migrations `0032_whatsapp.sql` and `0034_discord.sql` each replace the daily usage table to extend its channel constraint, preserving earlier counters. Discord and WhatsApp use separate introduction tables and share an opaque delivery sequence in `whatsapp_messages`. Their negative delivery IDs stay distinct from positive Telegram IDs. The Discord Durable Object keeps active DM sessions and a Gateway resume checkpoint until the last session expires.

GitHub Deploy applies `0028_daily_usage.sql` before the new Worker. It creates the reporting tables and a trigger and adds nullable visit digests to mail jobs and email challenges. The previous Worker can ignore these additions. No write pause or session reset is required. Recovery to an earlier schema requires a compatible Worker before traffic resumes.

- `users.service` is a manually managed reporting flag. All existing and new accounts default to `0`. Set it to `1` for service accounts. This grants no permissions and the field is omitted from profiles. Accounts without either an email or a linked messenger identity are excluded from both counts, usage and AI rankings.
- `daily_usage` contains a read flag, addition count and reported AI cost in USD ticks per account, UTC day and channel. The report excludes currently marked service accounts, including their earlier activity. Deleting the account cascades to its counters. No event history is scanned or backfilled.
- `campaign_visits` receipts expire after 24 hours. Pending mail jobs, email challenges and Telegram login sessions may also hold a digest until completion or expiry. An insert increments `daily_campaigns` through a trigger. The registration batch consumes a live digest once after a successful account insert. The conversion belongs to the visit date. Campaign totals are independent of later account classification or deletion.
- Five-minute maintenance removes expired visits and rows outside the 30-day reporting window in bounded batches.

## Migration `0029` for landing and app referrers

GitHub Deploy adds `daily_referrers` before publishing the Worker. Older Workers ignore this standalone table. No write pause or session reset is needed. The primary key is UTC day and source. An atomic upsert limits distinct external domains to 100 per day and counts additional domains together. The report uses every request in the selected window for percentages, including the long tail outside the top five. Maintenance removes data older than the rolling 30 days in bounded batches.

## Migration `0030` for registration

`users.terms_accepted` is an internal boolean. The migration sets it to 1 for every existing account to preserve access. This backfill records no historical acceptance time. The default for future inserts is 0. Email registration, Telegram browser registration and private bot registration set it to 1 after the agreement step. It is independent of `users.service` and report access.

## Migration `0031` for the Telegram introduction

`0031_telegram_introductions.sql` adds an initially empty table. Existing and new accounts receive the introduction on their next ordinary Telegram request. Deleting the account cascades to its marker. Triggers expire pending confirmations on unlink or account transfer. Apply the migration before switching Workers. Older Workers ignore the table and writes can continue during the upgrade.
