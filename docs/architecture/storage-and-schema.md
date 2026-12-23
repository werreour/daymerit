---
title: Storage and Schema
description: D1 account ownership, calendar indexes, sign-in requests, delivery receipts, retention and account deletion.
---

Both the calendar and owner dashboard bind the same Cloudflare D1 database as `DB`. The information site has no database binding. The ordered [SQL migrations](https://github.com/werreour/daymerit/tree/main/migrations) define the physical schema and triggers. The [Drizzle mappings](https://github.com/werreour/daymerit/tree/main/src/server/models/orm) give application queries typed columns and references.

## Data conventions

- **INTEGER/DATE** stores an instant as signed epoch milliseconds, the same unit as JavaScript `Date.now()`. Checks enforce the JavaScript date range. Calendar days, months and local times are civil strings. A day stays on the day the user chose even across a time-zone change. Convert units explicitly at API and provider boundaries.
- **INTEGER/BOOLEAN** stores exactly `0` or `1`. Column checks reject other values. Optional settings use SQL `NULL` to mean unset.
- An account ID is `acct_<uuid>`. Provider identities live in `linked_accounts`. The server binds the owner before it calls a model or tool. Only migrated accounts may have a private `replay_scope` to match older hashed quotas and idempotency keys.
- Use Drizzle builders for ordinary reads and writes, including conditional changes, upserts and batches. Keep explicit SQL for migrations, triggers and operations that need a specific atomic statement or indexed query plan. Document the reason and test the resulting plan.

### Choosing a query builder

Use a Drizzle `insert`, `update` or `delete` with a subquery when a write depends on other rows. A separate read followed by a write adds a round trip and lets the state change in between. When a batch uses SQLite's `changes()`, keep the dependent write immediately after the statement it checks.

The [conditional insert helper](https://github.com/werreour/daymerit/blob/main/src/server/models/orm/insert-when.ts) handles one gap in Drizzle's SQLite builder. Its `insert().select()` requires all destination columns in schema order. Use `insertWhen` for a guarded insert that must omit columns so SQLite supplies their defaults. For example, a new bot turn supplies the message and owner while SQLite assigns its sequence and creation time. The helper uses Drizzle column names and encoders. Ordinary inserts still use `.values()`.

## Reading the schema

Each diagram shows the columns involved in one operation. Read the symbols at each end of a line. Two bars mean exactly one, a circle and bar mean zero or one, and a fork means many. A circle beside the fork allows zero and a bar requires at least one. For example, an account can have several linked providers but only one email address.

A solid line means the parent key forms part of the child’s primary key. A dashed line shows a relationship independent of the child’s primary key. **PK** marks the columns of a primary key. **UK** marks a unique value. Lines show how records relate, including links the application maintains. The [deletion rules](#deleting-an-account) explain which rows D1 removes automatically. In the diagrams, **DATE** means INTEGER/DATE, **BOOLEAN** means INTEGER/BOOLEAN and **JSON** means a document stored as TEXT.

## Core tables

### Identity and access

```mermaid
erDiagram
    %% An account may have one email address and several linked providers. Each provider and sender pair identifies one account.
    users ||--o| account_emails : uses
    users ||..o{ linked_accounts : links
    users {
        TEXT id PK
        TEXT language
        TEXT time_zone
        TEXT theme
        BOOLEAN terms_accepted
        BOOLEAN service
        DATE created_at
    }
    account_emails {
        TEXT user_id PK
        TEXT email UK
        DATE verified_at
        TEXT password_scheme
    }
    linked_accounts {
        TEXT provider PK
        TEXT provider_id PK
        TEXT user_id
    }
```

Look up a sender by `(provider, provider_id)`. The unique pair `(user_id, provider)` also lets the app find that account’s link for a particular messenger. The same account can sign in through an email address and several messengers without duplicating its calendar. The application maintains both links to `users`.

| Table                 | What it stores and how it is used                                                                                                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`               | One account with language, time zone, theme, terms acceptance, service flag, voice language, calendar preferences, point target and revision. Date format, time format and first weekday must be set together. Target period and integer hundredths must also be set together. |
| `account_emails`      | One unique address per account, verification time, salt, hash and the current `pbkdf2-hmac-v1` scheme.                                                                                                                                                                         |
| `linked_accounts`     | Maps a provider and sender identity to one owner. A unique owner and provider pair prevents duplicate links.                                                                                                                                                                   |
| `auth_requests`       | Temporary login, linking and renewal state keyed by request hash. Stores the initiating application, target, sender, expiry and any required parent session.                                                                                                                   |
| `browser_sessions`    | Approved sessions keyed by cookie hash, with an owner, application, approval method, approval time and expiry. The `login_handoff` trigger creates a temporary row for approved messenger sign-ins.                                                                            |
| `identity_approvals`  | Single-use proof for sensitive actions bound to the initiating browser, account and current identity. The email change link and code share an attempt budget.                                                                                                                  |
| `email_challenges`    | Hashed registration, verification, attachment, address change and reset credentials, including expiry and consumption state.                                                                                                                                                   |
| `mail_jobs`           | Email work with a delivery lease, expiry and owner when applicable. Account deletion removes queued account mail.                                                                                                                                                              |
| `local_email_preview` | Local-only test inbox for development mail.                                                                                                                                                                                                                                    |
| `oauth_clients`       | Registered MCP client metadata and redirect URIs.                                                                                                                                                                                                                              |
| `oauth_codes`         | Short-lived authorization codes tied to the account, client, redirect and PKCE challenge.                                                                                                                                                                                      |
| `oauth_grants`        | Account authorizations for connected clients. The connections list uses an owner, revocation, creation time and ID index.                                                                                                                                                      |
| `oauth_tokens`        | Hashed access and refresh credentials. Grant deletion cascades to its tokens.                                                                                                                                                                                                  |
| `mcp_tokens`          | Historical token ownership still considered during account cleanup and adoption.                                                                                                                                                                                               |
| `shortcut_tokens`     | One hashed, revocable Shortcuts credential per account.                                                                                                                                                                                                                        |
| `shortcut_leases`     | One fenced turn lease per owner. The lease holder must match before release, so a delayed cleanup cannot release a replacement lease.                                                                                                                                          |
| `request_limits`      | Keyed rate counters with an indexed reset time.                                                                                                                                                                                                                                |

### Calendar and scoring guide

```mermaid
erDiagram
    %% One calendar contains many events and at most one scoring guide. An event ID is unique within its owner’s calendar.
    users ||--o{ events : owns
    users ||--o| user_rubrics : configures
    users {
        TEXT id PK
        INTEGER calendar_revision
        TEXT date_format
        TEXT time_format
        TEXT week_start
        TEXT target_period
        INTEGER target_hundredths
    }
    events {
        TEXT user_id PK
        TEXT id PK
        TEXT date
        TEXT time
        TEXT title
        INTEGER points
        TEXT context
        TEXT description
        INTEGER version
        DATE created_at
        DATE updated_at
    }
    user_rubrics {
        TEXT user_id PK
        JSON document
        INTEGER version
        DATE updated_at
    }
```

D1 checks the event owner against `users.id`. Two owners can reuse an event ID, so a detail query must match both parts of the key. Guide edits use `user_rubrics.version`, independently of the event version and the calendar revision.

| Table                  | What it stores and how it is used                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `events`               | Activities keyed by `(user_id, id)`, with civil date and time, title, integer points, context, description, timestamps and optimistic version.  |
| `user_rubrics`         | One versioned scoring guide document per account. Its independent revision prevents a stale edit from overwriting a newer guide.                |
| `user_daily_summaries` | Trigger-maintained point sum and entry count keyed by owner and day. Used to render a month and calculate totals without loading activity text. |
| `calendar_months`      | One owner and month pair for each nonempty month. Day insertion and deletion triggers maintain membership for the month picker.                 |

A guide is a JSON object with Markdown notes and up to 200 rules. Rule IDs are unique. The [shared validator](https://github.com/werreour/daymerit/blob/main/src/shared/schemas.ts) accepts fixed integer points or an inclusive range, with endpoints from −999 to 999. Both reads and writes enforce the 60,000-byte UTF-8 limit.

```json
{
  "notes": "Score completed activities.",
  "rules": [
    {
      "id": "walk",
      "title": "Walk",
      "unit": "one walk",
      "criteria": "Use the upper bound for an hour or more.",
      "points": { "min": 1, "max": 3 }
    }
  ]
}
```

The version and update time are separate columns. The application reads and replaces the guide as a unit, so rules do not need individual lookups or a join. An empty guide is `{"notes":"","rules":[]}`. The validator rejects unknown fields, duplicate IDs and reversed ranges. Notes allow 20,000 characters. Each rule requires an ID of 1–80 letters from the ASCII alphabet, digits, underscores or hyphens, plus nonempty `title`, `unit` and Markdown `criteria` of up to 2,000 characters each. Use `"points": 2` for a fixed award. The byte limit applies to the whole serialized object, including non-ASCII text.

### Messaging and reporting

| Table                     | What it stores and how it is used                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `messenger_introductions` | First-turn and answer IDs with a decision per owner and messenger. Keeps the introduction from repeating.                                                                                        |
| `messenger_deliveries`    | Internal delivery ID, provider, external deduplication key, status, lease, attempts and admission state. Old settled digests without a known provider can expire or be identified on redelivery. |
| `scoring_work`            | Queued work ordered by sequence and tied to a delivery. An indexed pending queue preserves account order. Unlink and move triggers cancel affected work and clear the sender, payload and owner. |
| `bot_threads`             | Conversation summary by owner and chat. The empty marker supports indexed cleanup.                                                                                                               |
| `bot_turns`               | Ordered model and delivery checkpoints with a stable turn ID, explicit channel, owner and optional thread or delivery.                                                                           |
| `bot_operations`          | Mutation receipts bound to the exact turn and owner. Replay checks the call and arguments. Removing the turn cascades to its receipts.                                                           |
| `expired_shortcut_keys`   | Account-scoped digests reject duplicate writes after the original keyed turn expires. Removed with the account.                                                                                  |
| `daily_usage`             | Account, UTC day and channel aggregates for reads, additions and reported AI cost.                                                                                                               |
| `campaign_visits`         | Temporary campaign receipt used to count one signup within 24 hours.                                                                                                                             |
| `daily_campaigns`         | Aggregate views and signups per UTC day and campaign.                                                                                                                                            |
| `daily_referrers`         | Aggregate counts per UTC day and referral source.                                                                                                                                                |
| `preview_release`         | Active generation marker used to isolate the deployed preview from old work.                                                                                                                     |

## How one calendar edit reaches every view

```mermaid
erDiagram
    %% Each nonempty month has a summary for each occupied day. Each summary counts the events on that day and sums their points.
    user_daily_summaries ||..|{ events : counts
    user_daily_summaries }|..|| calendar_months : "falls in"
    user_daily_summaries {
        TEXT user_id PK
        TEXT date PK
        INTEGER points
        INTEGER count
    }
    events {
        TEXT user_id PK
        TEXT id PK
        TEXT date
        INTEGER points
    }
    calendar_months {
        TEXT user_id PK
        TEXT month PK
    }
```

Read these links by owner and civil date. A summary groups events for one day. Its first seven date characters give the month key. Triggers maintain both relationships, so a calendar read can skip the event rows.

`events` is the source of truth. A row has an account-local ID, a `YYYY-MM-DD` date, `HH:mm` time, title, signed points, context, description, version and creation/update instants. The shared input schema validates the civil date and time, trims titles to 1–300 characters and limits context and description to 50,000 characters each. D1 checks integer points from −999 through 999 and a positive integer version. The version protects an individual edit. The account revision protects a sequence of reads across many events.

Suppose the only event in June is a walk worth 3 points. July 1 already has two events worth 5 points in total. Move the walk from June 30 to July 1 and change its score to 4 in the same update.

| Step                | Rows affected                                              | Reason                                                                                                                                                                                                                                |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check the write     | One `events` row matched by owner, ID and expected version | A stale editor cannot replace a newer event.                                                                                                                                                                                          |
| Add the destination | July 1 changes from `(points=5, count=2)` to `(9, 3)`      | `events_daily_summary_update_move` uses the new score. The separate points trigger only runs when owner and date stay the same.                                                                                                       |
| Remove the source   | The June 30 summary disappears                             | The trigger deletes a last entry's summary. With other entries it would subtract the old 3 points and decrement the count.                                                                                                            |
| Update the picker   | June disappears and July stays                             | `month_close` probes the same owner's June date range for any remaining summary. `month_open` creates membership on the first new summary. Adding the destination first avoids closing and reopening a month during an in-month move. |
| Invalidate pages    | The owner's `calendar_revision` advances                   | A client holding an earlier snapshot must restart pagination.                                                                                                                                                                         |

A zero-point day can still have events. A missing summary means no events. These triggers run in the event statement, including when a bot writes the event. Writing a second rollup from the Worker would double count. The extra writes trade a little work on edits for a much smaller read on every calendar load.

The user's calendar format has three nullable columns. Set all three together (`dmy`, `mdy` or `ymd`, `12h` or `24h`, and `monday` or `sunday`) or clear all three. A target uses `target_period` (`day`, `week` or `month`) and `target_hundredths`. For example, 12.50 points per week is `('week', 1250)`. The range is 1–10,000,000 hundredths. A missing pair selects the default.

## Keyset pagination and indexed query plans

[CalendarReader](https://github.com/werreour/daymerit/blob/main/src/server/models/events-query.ts) reads the revision, visible days (including adjacent dates in the grid) and the account's nonempty months in one D1 batch. The last query grows with the number of distinct months. None of these queries loads an event description.

```sql
SELECT calendar_revision FROM users WHERE id = ?;
SELECT date, points, count FROM user_daily_summaries
WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date;
SELECT month FROM calendar_months WHERE user_id = ? ORDER BY month;
```

The last two tables use `WITHOUT ROWID` with primary keys `(user_id, date)` and `(user_id, month)`. SQLite can walk each owner's range in order. A month full of activity still returns one summary per nonempty date in the grid.

For an activity list, request one extra row to determine whether there is another page. The next cursor is the last **returned** row. The unique ID breaks ties when two events have the same date and time. Here is a shortened projection of a subsequent page, with the cursor inside the requested dates.

```sql
SELECT id, date, time, title, points
FROM events
WHERE user_id = ? AND date >= ?
  AND (date, time, id) < (?, ?, ?)
ORDER BY date DESC, time DESC, id DESC
LIMIT ?;
```

| Input                                            | Upper bound on the ordered index                        |
| ------------------------------------------------ | ------------------------------------------------------- |
| First page with an end date                      | `date <= to`                                            |
| Cursor later than the end date                   | `date <= to` already excludes the cursor and later rows |
| Cursor at or before the end date, or no end date | The strict tuple comparison shown above                 |
| Neither cursor nor end date                      | None, the owner and page size still apply               |

`events_user_date_time_id` starts with the owner and follows the exact descending order. An extra upper date predicate on a deep page can cause SQLite to start at the top of the date range and filter rows until it reaches the cursor. A small `LIMIT` alone does not bound that work. The snapshot is required with a cursor. The reader checks it against the revision in the same batch and returns HTTP 409 if the calendar changed.

The bots use `find_events` to answer questions like “When did I last go swimming?” or locate an entry before editing it. The web calendar has no event search box. With a text filter, the [bot query](https://github.com/werreour/daymerit/blob/main/src/server/models/events-query.ts) checks for a literal substring in the title, context or description. It reads up to 200 candidates per call in the account’s date range, newest first. The index narrows the range but cannot find a substring inside the text. A page with no matches can still have a continuation cursor. The [search logic](https://github.com/werreour/daymerit/blob/main/src/server/models/activity-search.ts) reports the searched range, partial results and number scanned. Text previews are truncated. Fetch a specific event with both owner and ID for its complete text.

OAuth connections use a similar cursor on creation time and ID. Recent conversation selection uses `bot_threads_user_chat_order` with the account, chat, a 24-hour lower bound and `LIMIT 1`. The cleanup and calendar tests in [tests/data](https://github.com/werreour/daymerit/tree/main/tests/data) inspect query plans against synthetic databases. Recheck query plans and D1 rows read whenever a filter, index or projection changes.

## Sign-in, sessions and credentials

```mermaid
erDiagram
    %% An approved messenger login creates a browser session. A session can have several short-lived identity approvals.
    browser_sessions |o..o| auth_requests : "issued for"
    browser_sessions ||..o{ identity_approvals : authorizes
    browser_sessions {
        TEXT cookie_hash PK
        TEXT user_id
        TEXT auth_method
        TEXT sender_id
        DATE created_at
        DATE approved_at
        DATE expires_at
        TEXT application
    }
    auth_requests {
        TEXT request_hash PK
        TEXT cookie_hash UK
        TEXT application
        TEXT provider
        TEXT purpose
        TEXT status
        TEXT user_id
        TEXT target_user_id
        JSON metadata
        DATE pending_until
    }
    identity_approvals {
        TEXT id PK
        TEXT user_id
        TEXT cookie_hash
        INTEGER attempts
        DATE expires_at
    }
```

The first link describes messenger **login** requests. Email sign-in creates a session directly. A request can still be waiting for approval, and a session can outlive the request. Approvals reference both the account and its session through foreign keys.

1. A Telegram sign-in starts a pending `auth_requests` row. The request hash identifies the approval. A distinct cookie hash identifies the browser. The `metadata` JSON provides context for the approval prompt, including `uiLanguage`, `ip`, `country`, `region`, `city`, `browser` and `os`. A dashboard request adds `dashboard` and a linking request can include `targetEmail`. Treat this as private, temporary data.
2. When a messenger login becomes approved, `login_handoff` inserts a temporary `browser_sessions` row in the same transaction. Both the cookie and its stored hash have a `p.` prefix. The row expires at `pending_until`. Ordinary account queries only accept the final cookie format. The polling browser exchanges the temporary key for a new random one in a D1 batch. The update checks the original key, application, approval and deadline before returning the row. It sets the session lifetime to 30 days for the app or 12 hours for stats. The matching request keeps the new hash until the original request deadline so repeated messenger callbacks see the same decision.
3. Session lookup uses the unique cookie hash, checks expiry and matches `application`. The dashboard accepts email or Telegram sessions for the configured owner. A dashboard Telegram request must target an account and can only be approved for that account. The same D1 binding supports both applications without a shared cookie.
4. Deleting a session invalidates dependent requests and cascades to its identity approvals. Replacing or removing an email invalidates old approvals and obsolete queued messages. The change link and code both prove access to the current address. Neither starts an unrelated session.

The partial `auth_requests_user`, `auth_requests_target`, `auth_requests_merge`, `auth_requests_sender` and `auth_requests_session` indexes cover distinct ways a pending operation can refer to an identity. The hash alone cannot find all pending work for a deleted account. Likewise, `email_challenges_user_active` narrows the lookup for an unused challenge while `email_challenges_user` includes consumed challenges for cleanup.

### Connected clients

```mermaid
erDiagram
    %% A registered client can have many one-time codes and many account grants.
    oauth_clients ||..o{ oauth_grants : receives
    oauth_clients ||..o{ oauth_codes : requests
    oauth_codes {
        TEXT hash PK
        TEXT user_id
        TEXT client_id
        TEXT redirect_uri
        TEXT challenge
        DATE expires_at
        BOOLEAN used
    }
    oauth_grants {
        TEXT id PK
        TEXT user_id
        TEXT client_id
        TEXT scope
        TEXT resource
        DATE created_at
        BOOLEAN revoked
    }
    oauth_clients {
        TEXT id PK
        TEXT name
        JSON redirect_uris
        DATE created_at
    }
```

A single client registration can serve many accounts. Each grant records which account authorized the client and which resource it can use. `oauth_clients.redirect_uris` is a JSON array of registered URI strings. A code is bound to the exact redirect URI, PKCE challenge, scope and resource.

```mermaid
erDiagram
    %% Each access or refresh token belongs to one grant. Revoking the grant ends that connection.
    oauth_grants ||..o{ oauth_tokens : groups
    oauth_grants {
        TEXT id PK
        TEXT user_id
        TEXT client_id
        BOOLEAN revoked
    }
    oauth_tokens {
        TEXT hash PK
        TEXT grant_id
        TEXT kind
        DATE expires_at
        BOOLEAN used
    }
```

The `oauth_grants_user_revoked_created_id` index lists active connections in creation order. `oauth_tokens_grant` finds the access and refresh credentials to revoke with a grant. See [MCP and OAuth](./mcp-and-oauth.md) for the protocol.

## What happens when a message is retried

```mermaid
erDiagram
    %% A delivery can enqueue one job and identify one turn. Many turns can share a thread, and a turn can exist without a thread.
    messenger_deliveries ||..o| scoring_work : queues
    messenger_deliveries |o..o| bot_turns : identifies
    bot_threads |o..o{ bot_turns : contains
    bot_threads {
        TEXT id PK
        TEXT chat_id
        TEXT language
        TEXT summary
        DATE updated_at
        TEXT user_id
        BOOLEAN is_empty
    }
    messenger_deliveries {
        TEXT id PK
        TEXT provider
        TEXT external_key
        TEXT status
        INTEGER attempts
        DATE lease_until
        DATE updated_at
        BOOLEAN rate_admitted
    }
    scoring_work {
        INTEGER sequence PK
        TEXT delivery_id UK
        TEXT generation
        TEXT user_id
        TEXT sender_id
        JSON payload
        DATE wake_after
        DATE completed_at
    }
    bot_turns {
        INTEGER sequence PK
        TEXT id UK
        TEXT user_id
        TEXT delivery_id UK
        TEXT thread_id
        TEXT channel
        BOOLEAN delivered
        DATE completed_at
    }
```

Both the job and the turn have a unique `delivery_id` referencing the same receipt. A delivery may stop before scoring begins. A Shortcuts turn has no messenger delivery. The optional thread groups turns from the same owner and chat. The application checks this link when attaching a turn.

A webhook, a queue item, a model turn and a tool mutation have different retry boundaries. Consider a provider delivering the same activity twice after a network interruption.

| Boundary     | Lookup and state                                                                                                  | What protects the write                                                                                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Webhook      | `messenger_deliveries` has a unique `(provider, external_key)` and an internal `id`. Status starts at `received`. | [Admission](https://github.com/werreour/daymerit/blob/main/src/server/models/scoring-work.ts) checks the current link, terms and delivery state before charging a quota. A redelivery cannot enqueue a second row with the same `delivery_id`.                                      |
| Queue        | `scoring_work` holds the pending owner, sender, generation and JSON update (`update_id` and optional `message`).  | `scoring_pending` orders unfinished rows by `(user_id, sequence)`. `scoring_recovery` finds overdue wakes for the active generation with fewer than three recoveries.                                                                                                               |
| Conversation | `bot_turns` has a unique turn ID and an optional unique delivery reference. `sequence` orders history.            | The owner and chat must match before a thread can be attached. `bot_turns_user_thread` fetches recent turns in descending sequence. A turn can exist without a thread.                                                                                                              |
| Mutation     | `bot_operations` stores an operation ID, owner, turn, name, serialized `{userId, name, args}` and JSON result.    | The [bot store](https://github.com/werreour/daymerit/blob/main/src/server/models/bot.ts) checks the owner, turn, operation and arguments before returning a stored result. A conflicting repeat fails with HTTP 409. A composite foreign key ties the receipt to that owner's turn. |

### Conversation history and operation receipts

```mermaid
erDiagram
    %% A turn can have several operation receipts. Each receipt references both the turn and its owner.
    bot_turns ||..o{ bot_operations : records
    bot_turns {
        INTEGER sequence PK
        TEXT id UK
        TEXT user_id
        TEXT chat_id
        TEXT thread_id
        TEXT user_text
        JSON state
        JSON routing
        TEXT reply
        BOOLEAN memory_saved
        DATE completed_at
    }
    bot_operations {
        TEXT id PK
        TEXT user_id
        TEXT turn_id
        TEXT operation
        JSON arguments
        JSON result
        DATE created_at
    }
```

`bot_turns.state` starts as `[]`. It holds a sequence of [model items](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/ai-types.ts), such as a message with `role` and `content`, a tool call with `call_id`, `name` and `arguments`, or a tool result with `call_id` and `output`. A bound turn's `routing` records `inScope`, `threadId`, `language`, `productHelp` and `calendarLookup`. The reply, delivery flag and memory checkpoint survive retries separately. A failure to send the answer does not undo an already saved event.

Completing or cancelling work sets `completed_at` and clears the owner, sender and payload together. A D1 check rejects a half-cleared row. Unlinking or moving a messenger account cancels matching pending work using `scoring_sender` and expires an unanswered introduction. Shortcuts use a per-account lease and claim ID instead of a provider delivery. When a keyed Shortcuts turn expires, a digest in `expired_shortcut_keys` prevents replay without keeping the original conversation.

## Reporting costs

```mermaid
erDiagram
    %% An account has at most one usage row per UTC day and channel. Each row accumulates reads, additions and cost.
    users ||--o{ daily_usage : generates
    users {
        TEXT id PK
        BOOLEAN service
    }
    daily_usage {
        TEXT day PK
        TEXT user_id PK
        TEXT channel PK
        BOOLEAN did_read
        INTEGER additions
        INTEGER usd_ticks
    }
```

Two calendar reads on the same UTC day and channel set a single `did_read` flag. Adding two distinct events increments `additions` twice. Opening the calendar through another channel creates a separate row for the same owner. The dashboard counts distinct owners across channels.

[Dashboard queries](https://github.com/werreour/daymerit/blob/main/src/stats/server/reports.ts) start with UTC reporting days. A calendar date and a usage day can differ. The primary key of `daily_usage` is `(day, user_id, channel)`. One row records a read flag, additions and integer USD ticks (10 billion per dollar). Reads set a flag, so refreshing the same view does not count as another reader. Active counts deduplicate people across channels and exclude service accounts. `daily_usage_user` gives deletion a direct path by owner.

### Campaigns and referrals

```mermaid
erDiagram
    %% A daily campaign total counts visits by day and tag. Its temporary visit receipts expire independently.
    daily_campaigns ||..o{ campaign_visits : counts
    daily_campaigns ||--o{ daily_campaign_steps : aggregates
    daily_campaign_steps {
        TEXT day PK
        TEXT tag PK
        TEXT step PK
        INTEGER visits
    }
    daily_campaigns {
        TEXT day PK
        TEXT tag PK
        INTEGER views
        INTEGER signups
    }
    campaign_visits {
        TEXT digest PK
        TEXT day
        TEXT tag
        BOOLEAN converted
        TEXT steps
        DATE expires_at
    }
```

A visit increments one campaign total. A signup can credit that same day and tag while the receipt is valid. Referral counts use a separate key, `(day, source)`, and have no receipt or owner column.

[Campaign progress](https://github.com/werreour/daymerit/blob/main/migrations/0053_campaign_steps.sql) uses only existing tagged landing receipts. A nullable JSON set holds the actions observed during the receipt's 24 hours. Legacy and app-only receipts keep a null set. The dashboard uses measured landings as its denominator and groups actions by the UTC day of arrival. Each action can count once per visit. The dashboard exposes only aggregate counts, never individual histories. Deleting the daily campaign after 30 days cascades to its action totals.

Browser batches carry a fixed list of action names, with no free text or click positions. One flag indicates ten continuous seconds with the document visible. Scroll thresholds measure the fraction of scrollable distance covered and include jumps to sections. Navigation, interruption or rate limits can lose client signals. A missing signal cannot prove abandonment. Server triggers count messenger requests, sender confirmation steps, email registration requests and actual account creation independently. Existing accounts can start sign-in without producing a signup.

With scope `all`, the Deploy workflow applies the additive migration, publishes the app, then publishes the site and dashboard. For separate releases, deploy the app first. An earlier app ignores the new fields and can count step batches against the view limit. If the original receipt was never stored, the earlier app can count a later batch as a view. Earlier clients can still submit a plain receipt. To roll back the app to the preceding version, keep migration 0053 in place. The earlier app writes receipts with null `steps`, which the new triggers skip. Older reports continue to read only views and signups.

The information site checks a separate 20-per-minute limit per client address for each of arrivals, campaign views and step batches before sending a metric to the app. A failed metrics call leaves page delivery unaffected. The app looks up the current UTC day and label using the daily table's primary key. Only an unknown label needs a reservation in `request_limits`. Each address bucket can introduce five campaign tags and five referral domains per UTC day. Additional unknown domains count toward `Other`. Additional unknown campaign tags receive no visit receipt. Established labels remain countable. The database stores a hash of the limit key, and the window expires after 24 hours.

The dashboard still has real read costs. Its account total considers all accounts with an identity. Period reports group usage and rank spend across the selected days. A top list limits returned rows, while aggregation still visits eligible rows. Campaigns and referrers have day-first keys for the same reason. Inserting a campaign visit increments the daily view total via `campaign_view`. A converted flag prevents repeat signup credit.

## Expiry and account deletion

Every five minutes [expiry sweeps](https://github.com/werreour/daymerit/blob/main/src/server/models/expiry.ts) delete indexed batches of 500 expired records, up to 20 passes per category. Full batches continue. Quiet tables drop out. Settled delivery receipts have a 30-day window and remain while referenced. A cursor advances past those receipts using the timestamp, status and row ID. One extra covering-index read in the same batch prevents a referenced page from blocking later deletions. Every five minutes and at 03:00 UTC, the [history cleanup](https://github.com/werreour/daymerit/blob/main/src/server/models/retention.ts) removes unlinked turns and empty threads after seven days and completed linked turns after 14 days. Live work and leases remain protected. Reads also check age.

Account deletion uses a single ordered batch, including bot history, approvals, credentials, counters, replay markers and pending mail. A final message to a verified address is attempted only after success. No retry job survives the account. [Cleanup tests](https://github.com/werreour/daymerit/blob/main/tests/data/account-cleanup.test.ts) classify each table and verify that a second account remains intact.

### What survives cleanup

| Data                           | Eligibility and access path                                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unlinked turns                 | Seven days from `coalesce(completed_at, created_at)`. `unlinked_age` only contains rows with no thread.                                                                                                                   |
| Linked turns                   | Fourteen days after completion. `bot_turns_expiry` orders by completion with sequence as the tie-breaker. An unfinished linked turn has no completion time.                                                               |
| Empty threads                  | Seven days since `updated_at` with `is_empty = 1`. Turn triggers maintain this flag. The delete checks again for turns belonging to that owner.                                                                           |
| Scoring and delivery           | Pending scoring has a one-day lifetime. Completed work is eligible after seven days. The 30-day receipt sweep uses `messenger_deliveries_settled_expiry`. Live delivery leases and active work protect in-progress turns. |
| Sign-in and delivery deadlines | Expiry indexes on request, session, approval, challenge, mail, OAuth and quota tables allow small ordered batches. Local preview mail expires after a day.                                                                |

Each history cleanup run examines up to eight 90-key pages per turn category, then up to eight batches of 100 per maintenance operation. Expiry is an eligibility threshold. A backlog can delay physical deletion, so the [turn lifetime predicate](https://github.com/werreour/daymerit/blob/main/src/server/models/turn-lifetime.ts) also guards reads and updates.

### Deleting an account

The [account handler](https://github.com/werreour/daymerit/blob/main/src/server/models/users.ts) and [shared cleanup statements](https://github.com/werreour/daymerit/blob/main/src/server/models/account-cleanup.ts) perform both explicit deletes and D1 cascades. Deleting just the `users` row is insufficient.

1. Revoke Shortcuts, OAuth and historical MCP credentials. Remove pending challenges, requests, sessions, addresses and links. Delete dependent approvals via their session and account foreign keys.
2. Remove account rate keys and mail jobs. Mark unfinished scoring complete with its private fields cleared. Delete turns before threads. Each turn deletion cascades to its operation receipts.
3. Delete events while the owner still exists for revision and summary triggers. Explicitly delete remaining summaries and the guide. Delete the owner last. D1 cascades remove month membership, introductions, daily usage, remaining shortcut keys and leases.
4. Aggregate campaign and referrer counts have no account column. Detached delivery receipts and cleared work may remain until their own expiry. They do not retain the turn text. Account deletion does not wait for the ordinary history sweep.

### Verifying a change locally

Use the repository's synthetic fixtures. Run `npx vitest run tests/data` from the repository root. In particular, [calendar query tests](https://github.com/werreour/daymerit/blob/main/tests/data/calendar-query-plans.test.ts) compare summaries with event totals and check the SQL planner. [Technical retention tests](https://github.com/werreour/daymerit/blob/main/tests/data/technical-retention.test.ts) cover cleanup boundaries. Check `PRAGMA foreign_key_check` as well as application-owned links. SQLite cannot detect an orphan in a column without a declared foreign key.

The [maintenance plan tests](https://github.com/werreour/daymerit/blob/main/tests/data/maintenance-plans.test.ts) exercise the queries that the scheduler actually prepares. In particular, `delivery_abandoned` indexes only receipts whose status is `received` or `processing`. SQLite can use it when the two fixed statuses appear literally in the predicate. Binding the list as parameters caused a full scan and a temporary sort in the local plan. The cutoff and page size remain bound. The daily reporting tables use composite primary keys, so a batch of 500 can stop partway through a busy day.

For a new hot path, inspect `EXPLAIN QUERY PLAN` on the SQL emitted by Drizzle. Look for an owner or date range search on the intended index, and investigate a full scan or temporary sort on a paged read. Include equal timestamps, a deep cursor, a different owner and a large out-of-range history in the fixture. The plan explains the access path. Measure rows read and written separately, including secondary indexes and trigger work.
