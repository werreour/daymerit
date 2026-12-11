---
title: Telegram and AI
description: Authenticated Telegram webhook handling, Apple Shortcuts & Siri message turns, durable D1 leases, two-model xAI routing and scoring, turn compaction, and idempotent tool receipts.
---

Daymerit's shared scoring runner (`processScoringMessage` in [src/server/use-cases/bot/scoring-agent.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/scoring-agent.ts)) serves two channels—the Telegram webhook (`POST /webhook`) and Apple Shortcuts & Siri (`POST /shortcuts/message`)—and returns `ScoringMessageResult { reply, links }`. Callers pass an explicit channel-scoped `turnId` (for Telegram, `telegram-<update_id>`). Everything runs inside the Cloudflare Worker with D1 state—no background queues or external orchestrators are used.

## Webhook Authentication and Admission

[src/server/http/telegram/webhook.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/telegram/webhook.ts) validates every incoming delivery before touching AI or account state:

1. **Secret header**: Compares SHA-256 digests of `X-Telegram-Bot-Api-Secret-Token` and `env.TELEGRAM_WEBHOOK_SECRET` in constant time (`sameSecret`). Missing or wrong secrets return `403`.
2. **Method, configuration, and size**: Requires `POST`, configured `TELEGRAM_BOT_TOKEN` and `XAI_API_KEY` (`503` otherwise), and a UTF-8 JSON body of at most **20,000 bytes** (`413` if larger).
3. **Private chat filtering ([src/server/use-cases/bot/schemas.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/schemas.ts))**: Only private non-bot chats where `chat.id === sender.id` and `sender.id` matches `/^[1-9]\d{0,19}$/` are actionable, and only `message` (text up to 4096 chars) or `callback_query` (never both). Non-actionable updates return `200 OK` immediately.
4. **Durable delivery lease ([src/server/models/telegram-deliveries.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/telegram-deliveries.ts))**:
   - Claims `telegram_deliveries(update_id)` with a **180-second** lease (`LEASE_SECONDS = 180`) and up to **3 attempts** (`MAX_DELIVERY_ATTEMPTS = 3`).
   - Already settled (`done` or `failed`) updates return `200 OK` so Telegram stops retrying.
   - An active lease held by another invocation returns `503 Busy`.
   - Before every auth check, account load, DB turn call, and xAI call, the runtime calls `lease.renew()`. If the lease was lost to another worker, processing aborts cleanly.
   - Settled receipts (`done` or `failed`) are retained for **30 days** for duplicate protection and probabilistically pruned in batches of 100 (10% chance on completion/terminal failure).
5. **One-time rate-limit admission ([src/server/models/rate-limits.ts](https://github.com/werreour/daymerit/blob/main/src/server/models/rate-limits.ts))**:
   - Regular text messages use the `scoring` bucket (`12` updates per `60s` per sender); `/start` commands and auth callbacks use the `control` bucket (`30` updates per `60s` per sender).
   - Admission transitions `telegram_deliveries.rate_admitted` (`0 -> -attempt -> +attempt`) and increments `request_limits` inside a single atomic D1 batch, so retries never double-charge quota and stale leases cannot consume quota.
   - Rate-limited deliveries are marked terminally `failed` (returning `200 OK` to Telegram) and send at most one rate-limit notice per `retryAfter` window.

## Auth Before Account Provisioning

In [src/server/use-cases/bot/runtime.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/runtime.ts), `createTelegramAuthComposer` runs **before** account resolution. Handling `/start auth_<challenge>` and `auth:approve/deny:<challenge>` callbacks first ensures sign-in or linking never creates an account before the user explicitly approves.

Plain `/start` replies with localized help copy. Any other private text message resolves the user via `telegramAccount(env, senderId, language)` and binds `new BotStore(env, profile.id)` once outside the model layer.

## Two-Model xAI Pipeline

[src/server/use-cases/bot/xai.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/xai.ts) exports the shared default model constants (`DEFAULT_XAI_MODEL = 'grok-4.7'` and `DEFAULT_XAI_ROUTER_MODEL = 'grok-4.20-0309-non-reasoning'`) and calls `https://api.x.ai/v1/responses` with `store: false`, a 60-second request timeout, and a 256 KB maximum response size:

1. **Router (`XAI_ROUTER_MODEL`, default `grok-4.20-0309-non-reasoning`, `max_output_tokens: 300`)**:
   - Receives up to 8 recent threads for the chat, up to 4 recent replies from the latest thread, the incoming message (truncated to 4000 chars), and the user's preferred language.
   - Outputs strict JSON schema `{ inScope, threadId, language }`. In-scope requests include recording/editing/removing/reviewing personal activities, brief record-grounded reflections, recaps, and pattern summaries about logged Daymerit activities, points, and targets, discussing scores, changing scoring rules or daily/weekly/monthly point targets and goals, and Daymerit account/time-zone/sign-in/linking help.
   - Off-topic requests (general coding, essays, homework, training or study plans and programs, long-form writing, general advice, roleplay, unrelated chat—even if referencing logged activities) get a localized refusal without calling the scoring model.
   - In-scope turns bind to an existing thread or create a new thread ID equal to `turn.id` (`telegram-<update_id>`, `shortcut-<32hex>`, or `shortcut-<uuid>`).
2. **Scoring assistant (`XAI_MODEL`, default `grok-4.7`, `reasoning: { effort: 'low' }`, `max_output_tokens: 2000`, `parallel_tool_calls: false`)**:
   - Receives a system prompt containing the scoring guide, account preferred language, account point target settings (loaded in `openBotTurn`), account time zone (or instructions to ask and call `set_timezone` before resolving relative dates), thread summary, and up to 8 prior turns from that thread.
   - **Language & target policy**: Both scoring guide edits and new events (`title`, `context`, `description`, `scoreReason`) continue in the existing language of the scoring guide and existing events (or use the account's preferred language `preferences.language` when starting fresh), unless the owner explicitly instructs another language or a multilingual format. Editing an existing event preserves its current language unless the owner asks to change it. (Internal conversation memory summaries in `bot_threads.summary` remain English.) When `target.usesDefaultTarget` is `true`, the assistant asks whether the owner wants to keep or adjust the target (advisory, without blocking logging) and never saves a target without the owner choosing or confirming it.
   - Runs a checkpointed loop of up to **8 model steps**, at most **8 pending tool calls per response**, **16 total tool calls per turn**, and a **90-second** wall-clock turn window (`TURN_WINDOW_MS = 90_000`).
   - Collects direct links (`<PUBLIC_URL>/?view=day&date=...` for event writes, `/?screen=rubric` for guide writes, or `/#settings` for `set_point_target`) for every successful mutation. On Telegram (`appendLinks: true`), those links are appended to the plain-text reply chunked to 3800 characters per Telegram message.
3. **Summarizer (`XAI_ROUTER_MODEL`, `max_output_tokens: 1200`)**:
   - After delivery, compacts the previous thread summary plus current turn tool outcomes (bounded to 24 KB via `buildSummarizeInput`) into an English factual summary (up to 3500 chars) stored on `bot_threads.summary`.
   - Failures after delivery throw `PostDeliveryError` (carrying the delivered `ScoringMessageResult`). On Telegram, transient failures release the delivery lease and return `503` on attempts 1–2 while retries resume saved state without resending; terminal failures (including attempt 3) settle with `200` and suppress a second failure notice.

## Apple Shortcuts & Siri Channel

[src/server/http/shortcuts.ts](https://github.com/werreour/daymerit/blob/main/src/server/http/shortcuts.ts) exposes `POST /shortcuts/message` over the same `processScoringMessage` runner with synchronous HTTP semantics:

- **Thread isolation and clean speech**: Uses `chatId: shortcut:<userId>`, `appendLinks: false`, and a no-op `send` callback so `reply` stays clean for Siri speech while mutation links are returned separately in JSON as `{ reply, links }`. Events created through Shortcuts use the same `tg-<operationId>` ID convention as Telegram.
- **Optional time zone bootstrap**: If `users.time_zone` is `NULL` and the request body includes a valid IANA `timeZone`, `setUserTimeZoneIfUnset()` saves it conditionally (`WHERE id = ? AND time_zone IS NULL`) before running the turn.
- **Idempotency and replay**: An optional `Idempotency-Key` header matching `/^[\w-]{1,64}$/` derives `turnId = shortcut-<first 32 hex chars of SHA-256(userId:key)>`; replaying an already-delivered turn returns the stored reply and recomputed `links` without re-calling xAI or duplicating writes. Omitting the header generates `shortcut-<randomUUID>`, so retries are not deduplicated.
- **Concurrency lease and mid-turn revocation**: Each turn claims a **95-second** per-user lease (`SHORTCUT_LEASE_SECONDS = 95`, slightly longer than `TURN_WINDOW_MS = 90_000`) in `request_limits` (`shortcut-inflight:<userId>`) and releases it in `finally`; overlapping requests fail with `429` (`Retry-After: 5`). Before every xAI request (`beforeRequest`) and every `BotService` call (`openTurn`, `routeTurn`, `saveSummary`, `saveState`, `runTool`), `isShortcutTokenActive()` checks D1 so revoking or rotating the token aborts in-flight turns with `401`.
- **Post-delivery summarization failures**: If summarization throws `PostDeliveryError` with `delivered` attached after the reply was already produced, `POST /shortcuts/message` still returns `200 { reply, links }`.

## Bot Tools and Idempotent Mutation Receipts

The scoring model has access to eight strict-schema tools ([src/server/use-cases/bot/tool-definitions.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/tool-definitions.ts) and [src/server/use-cases/bot/tools.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/tools.ts)):

| Tool               | Type  | Behavior                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_rubric`      | Read  | Returns current scoring guide and version (fails `413` if serialized UTF-8 exceeds 64 KB).                                                                                                                                                                                                                                                  |
| `find_events`      | Read  | Searches newest-first (default `20` matches per call; up to `200` when both `from` and `to` are provided and span at most `36` inclusive days, otherwise capped at `20`), returning server-computed `totalPoints`. Text queries default to a 90-day window and scan at most 200 indexed candidates per call with `nextCursor` + `snapshot`. |
| `add_event`        | Write | Computes `points = unitPoints * quantity` on the server from the referenced `ruleId` and `rubricVersion` (`scoreForRule`). Stores title/context/description/score reason in the existing guide/event language (or account preferred language when starting fresh, unless instructed otherwise) and `id = tg-<operationId>`.                 |
| `edit_event`       | Write | Optimistic-concurrency update requiring `id` and current `version` (preserving the event's existing language unless asked to change it).                                                                                                                                                                                                    |
| `delete_event`     | Write | Optimistic-concurrency delete requiring `id` and current `version`.                                                                                                                                                                                                                                                                         |
| `update_rubric`    | Write | Replaces the scoring guide requiring current `version` (continuing in the existing guide language, or using the account's preferred language when starting fresh, unless explicitly instructed otherwise); does not rescore old events.                                                                                                     |
| `set_timezone`     | Write | Saves a validated IANA time zone on `users.time_zone` and returns `{ timeZone, currentLocalDateTime }`.                                                                                                                                                                                                                                     |
| `set_point_target` | Write | Saves an explicit point target (`day`/`week`/`month`, `0.01..100000`) fenced on `users.id` when chosen or confirmed by the owner, clearing `usesDefaultTarget` (including `20/day`). Does not rescore events.                                                                                                                               |

Every write tool (including `set_point_target`) computes `operationId = SHA-256("${turnId}:${callId}")` and commits both the D1 mutation and an insert into `bot_operations(id, arguments, result)` (`WHERE changes() > 0`) in **one atomic D1 batch** (`BotStore.commitOperation`). Because `bot_turns.state` checkpoints model tool calls before execution, a retry after a crash replays pending calls against `bot_operations`: matching arguments return the recorded receipt without re-applying the write (so a retried target call cannot overwrite a later target change), while conflicting arguments fail with `409`.

## Turn State Compaction and Failure Semantics

[src/server/use-cases/bot/state-budget.ts](https://github.com/werreour/daymerit/blob/main/src/server/use-cases/bot/state-budget.ts) bounds turn context size so D1 rows and model prompts stay predictable:

- Single model output cap: **60,000 bytes** (`MAX_MODEL_OUTPUT_BYTES`).
- `find_events` output cap: **48,000 bytes** (`MAX_FIND_EVENTS_OUTPUT_BYTES`), progressively trimming descriptions, previews, headers, and event count if needed so up to 200 bounded-range events typically fit cleanly; if tail rows must be dropped, `nextCursor` is recomputed from the last retained event so follow-up pagination never skips dropped rows.
- Turn state target/cap: compacts older `read_rubric`/`find_events` outputs once state exceeds **64,000 bytes** (collapsing older `find_events` pages with more than 25 events into per-day `{ date, count, points }` rollups while preserving `totalPoints`), trims oldest history pairs if over **150,000 bytes**, and raises `BotExecutionLimitError` (`413`) if still oversized.
- Transient errors release the lease (`status = 'processing', lease_until = 0`) and return `503` so Telegram retries. Terminal failures (attempt 3, `BotExecutionLimitError`, HTTP `429`, Telegram `400`/`403`) mark `status = 'failed'`, send a localized failure reply when appropriate, and return `200 OK`.
