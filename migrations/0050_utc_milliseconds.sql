DROP TRIGGER resolve_receipt;
DROP INDEX unresolved_receipts;
-- Refuse orphaned optional references before a LEFT JOIN could convert
-- them to NULL. Required references are checked by the target NOT NULL.
CREATE TABLE rekey_check (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM auth_requests WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=user_id)
);
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM auth_requests WHERE target_user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=target_user_id)
);
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM auth_requests WHERE merge_owner IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=merge_owner)
);
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM scoring_work WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=user_id)
);
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM email_challenges WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=user_id)
);
INSERT INTO rekey_check SELECT NOT EXISTS (
  SELECT 1 FROM mail_jobs WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM account_rekey WHERE previous_id=user_id)
);
DROP TRIGGER allocate_account_id;
DROP TRIGGER forget_account_id;

-- Rebuild the dependency graph with foreign keys enabled. All copying takes
-- place inside the migration transaction. Retain the old tables until every
-- new row has passed its constraints. Restore triggers only after the load so
-- copying visits and events cannot increment counters or revisions.
-- Text dates were UTC. Unix seconds convert once. shortcut_leases.deadline
-- already uses milliseconds. Zero lease sentinels therefore stay zero.

DROP TRIGGER remove_expired_keys;
DROP TRIGGER campaign_view;
DROP TRIGGER respect_shortcut_leases;
DROP TRIGGER require_mail_owner;
DROP TRIGGER month_open;
DROP TRIGGER month_close;
DROP TRIGGER events_revision_insert;
DROP TRIGGER events_revision_update;
DROP TRIGGER events_revision_delete;
DROP TRIGGER events_summary_insert;
DROP TRIGGER events_summary_delete;
DROP TRIGGER events_daily_summary_update_points;
DROP TRIGGER events_daily_summary_update_move;
DROP TRIGGER abandoned_scoring;
DROP TRIGGER delivered_turn_expiry;
DROP TRIGGER failed_turn_expiry;
DROP TRIGGER expire_turn_receipts;
DROP TRIGGER mark_thread_insert;
DROP TRIGGER mark_thread_change;
DROP TRIGGER mark_thread_delete;
DROP TRIGGER clear_orphaned_threads;
DROP TRIGGER cancel_unlink;
DROP TRIGGER cancel_move;
DROP TRIGGER login_handoff;
DROP TRIGGER invalidate_dependent_requests;
DROP TRIGGER protect_messenger_link;
DROP TRIGGER invalidate_email_approvals_after_change;
DROP TRIGGER invalidate_email_approvals_after_removal;
DROP INDEX mcp_tokens_user;
DROP INDEX request_limits_expiry;
DROP INDEX oauth_tokens_expiry;
DROP INDEX oauth_codes_expiry;
DROP INDEX oauth_codes_user;
DROP INDEX oauth_grants_user_revoked_created_id;
DROP INDEX email_challenges_expiry;
DROP INDEX email_challenges_user_active;
DROP INDEX email_challenges_email;
DROP INDEX email_challenges_user;
DROP INDEX oauth_tokens_grant;
DROP INDEX mail_jobs_owner;
DROP INDEX mail_jobs_email;
DROP INDEX mail_jobs_expiry;
DROP INDEX mail_jobs_recovery;
DROP INDEX expired_shortcut_owner;
DROP INDEX campaign_visits_expiry;
DROP INDEX daily_usage_user;
DROP INDEX shortcut_lease_expiry;
DROP INDEX local_preview_expiry;
DROP INDEX events_user_date_time_id;
DROP INDEX messenger_deliveries_settled_expiry;
DROP INDEX delivery_abandoned;
DROP INDEX scoring_pending;
DROP INDEX scoring_expiry;
DROP INDEX scoring_recovery;
DROP INDEX scoring_sender;
DROP INDEX bot_operations_user;
DROP INDEX bot_threads_user_chat_order;
DROP INDEX bot_turns_user_thread;
DROP INDEX bot_turns_expiry;
DROP INDEX empty_threads;
DROP INDEX unlinked_age;
DROP INDEX browser_sessions_expiry;
DROP INDEX browser_sessions_user;
DROP INDEX auth_requests_expiry;
DROP INDEX auth_requests_user;
DROP INDEX auth_requests_target;
DROP INDEX auth_requests_sender;
DROP INDEX auth_requests_merge;
DROP INDEX auth_requests_session;
DROP INDEX identity_approval_owner;
DROP INDEX identity_approval_cookie;
DROP INDEX identity_approval_expiry;
ALTER TABLE users RENAME TO old_users;
ALTER TABLE user_rubrics RENAME TO old_user_rubrics;
ALTER TABLE mcp_tokens RENAME TO old_mcp_tokens;
ALTER TABLE linked_accounts RENAME TO old_linked_accounts;
ALTER TABLE oauth_clients RENAME TO old_oauth_clients;
ALTER TABLE oauth_codes RENAME TO old_oauth_codes;
ALTER TABLE oauth_grants RENAME TO old_oauth_grants;
ALTER TABLE oauth_tokens RENAME TO old_oauth_tokens;
ALTER TABLE local_email_preview RENAME TO old_local_email_preview;
ALTER TABLE request_limits RENAME TO old_request_limits;
ALTER TABLE user_daily_summaries RENAME TO old_user_daily_summaries;
ALTER TABLE email_challenges RENAME TO old_email_challenges;
ALTER TABLE shortcut_tokens RENAME TO old_shortcut_tokens;
ALTER TABLE mail_jobs RENAME TO old_mail_jobs;
ALTER TABLE expired_shortcut_keys RENAME TO old_expired_shortcut_keys;
ALTER TABLE preview_release RENAME TO old_preview_release;
ALTER TABLE daily_campaigns RENAME TO old_daily_campaigns;
ALTER TABLE campaign_visits RENAME TO old_campaign_visits;
ALTER TABLE daily_referrers RENAME TO old_daily_referrers;
ALTER TABLE daily_usage RENAME TO old_daily_usage;
ALTER TABLE shortcut_leases RENAME TO old_shortcut_leases;
ALTER TABLE calendar_months RENAME TO old_calendar_months;
ALTER TABLE events RENAME TO old_events;
ALTER TABLE messenger_introductions RENAME TO old_messenger_introductions;
ALTER TABLE account_emails RENAME TO old_account_emails;
ALTER TABLE messenger_deliveries RENAME TO old_messenger_deliveries;
ALTER TABLE scoring_work RENAME TO old_scoring_work;
ALTER TABLE bot_threads RENAME TO old_bot_threads;
ALTER TABLE bot_turns RENAME TO old_bot_turns;
ALTER TABLE bot_operations RENAME TO old_bot_operations;
ALTER TABLE browser_sessions RENAME TO old_browser_sessions;
ALTER TABLE auth_requests RENAME TO old_auth_requests;
ALTER TABLE identity_approvals RENAME TO old_identity_approvals;

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  created_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  time_zone TEXT,
  theme TEXT CHECK (theme IN ('system', 'light', 'dark')),
  service INTEGER NOT NULL DEFAULT 0 CHECK(service IN (0,1)),
  terms_accepted INTEGER NOT NULL DEFAULT 0 CHECK(terms_accepted IN (0,1)),
  voice_language TEXT,
  date_format TEXT,
  time_format TEXT,
  week_start TEXT CHECK (
  (date_format IS NULL AND time_format IS NULL AND week_start IS NULL) OR
  (date_format IS NOT NULL AND time_format IS NOT NULL AND week_start IS NOT NULL
   AND date_format IN ('dmy','mdy','ymd') AND time_format IN ('12h','24h') AND week_start IN ('monday','sunday'))
),
  replay_scope TEXT UNIQUE,
  calendar_revision INTEGER NOT NULL DEFAULT 1
  CHECK(typeof(calendar_revision)='integer' AND calendar_revision>0),
  target_period TEXT,
  target_hundredths INTEGER CHECK (
  (target_period IS NULL AND target_hundredths IS NULL) OR
  (target_period IS NOT NULL AND target_period IN ('day','week','month')
   AND typeof(target_hundredths)='integer' AND target_hundredths BETWEEN 1 AND 10000000)
),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO users
  SELECT owner.account_id, language, CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER), time_zone, theme, service, terms_accepted, voice_language, date_format, time_format, week_start, CASE WHEN id<>owner.account_id THEN id END, calendar_revision, target_period, target_hundredths
  FROM old_users
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_users.id;

CREATE TABLE user_rubrics (
  user_id TEXT PRIMARY KEY NOT NULL,
  document TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  CHECK(typeof(updated_at)='integer' AND updated_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO user_rubrics
  SELECT owner.account_id, document, version, CAST(round(unixepoch(updated_at,'subsec')*1000) AS INTEGER)
  FROM old_user_rubrics
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_user_rubrics.user_id;

CREATE TABLE mcp_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO mcp_tokens
  SELECT id, owner.account_id, token_hash, name, CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER)
  FROM old_mcp_tokens
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_mcp_tokens.user_id;

CREATE TABLE linked_accounts (
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL, PRIMARY KEY(provider,provider_id), UNIQUE(user_id,provider));
INSERT INTO linked_accounts
  SELECT provider, provider_id, owner.account_id
  FROM old_linked_accounts
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_linked_accounts.user_id;

CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO oauth_clients
  SELECT id, name, redirect_uris, created_at*1000
  FROM old_oauth_clients;

CREATE TABLE oauth_codes (
  hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(used IN (0,1))
);
INSERT INTO oauth_codes
  SELECT hash, owner.account_id, client_id, redirect_uri, challenge, scope, resource, expires_at*1000, used
  FROM old_oauth_codes
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_oauth_codes.user_id;

CREATE TABLE oauth_grants (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  client_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(revoked IN (0,1))
);
INSERT INTO oauth_grants
  SELECT id, owner.account_id, client_id, scope, resource, created_at*1000, revoked
  FROM old_oauth_grants
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_oauth_grants.user_id;

CREATE TABLE oauth_tokens (
  hash TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('access','refresh')),
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(used IN (0,1))
);
INSERT INTO oauth_tokens
  SELECT hash, grant_id, kind, expires_at*1000, used
  FROM old_oauth_tokens;

CREATE TABLE local_email_preview (
  id TEXT PRIMARY KEY NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO local_email_preview
  SELECT id, recipient, subject, text, created_at*1000
  FROM old_local_email_preview;

CREATE TABLE request_limits (
  key TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  CHECK(typeof(reset_at)='integer' AND reset_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO request_limits
  SELECT CASE WHEN key GLOB 'shortcut-inflight:*' THEN 'shortcut-inflight:'||owner.account_id ELSE key END, count, reset_at*1000
  FROM old_request_limits
  LEFT JOIN account_rekey AS owner ON owner.previous_id=substr(key,19) AND key GLOB 'shortcut-inflight:*';

CREATE TABLE user_daily_summaries (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  points INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (user_id, date)
) WITHOUT ROWID;
INSERT INTO user_daily_summaries
  SELECT owner.account_id, date, points, count
  FROM old_user_daily_summaries
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_user_daily_summaries.user_id;

CREATE TABLE "email_challenges" (
  hash TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('register','verify','attach','reset','change_email')),
  email TEXT NOT NULL,
  user_id TEXT,
  language TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  password_salt TEXT
,
  source_email TEXT,
  visit_digest TEXT,
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(used_at IS NULL OR typeof(used_at)='integer' AND used_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO email_challenges
  SELECT hash, purpose, email, owner.account_id, language, expires_at*1000, created_at*1000, used_at*1000, password_salt, source_email, visit_digest
  FROM old_email_challenges
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_email_challenges.user_id;

CREATE TABLE shortcut_tokens (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(last_used_at IS NULL OR typeof(last_used_at)='integer' AND last_used_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO shortcut_tokens
  SELECT owner.account_id, token_hash, created_at*1000, last_used_at*1000
  FROM old_shortcut_tokens
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_shortcut_tokens.user_id;

CREATE TABLE mail_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('register','reset','attach','change_email','approve_change','approve_removal','changed','removed','deleted')),
  email TEXT NOT NULL,
  language TEXT NOT NULL,
  user_id TEXT,
  source_email TEXT,
  generation TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  dispatched INTEGER NOT NULL DEFAULT 0
,
  visit_digest TEXT,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(lease_until)='integer' AND lease_until BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(dispatched IN (0,1))
);
INSERT INTO mail_jobs
  SELECT id, kind, email, language, owner.account_id, source_email, generation, created_at*1000, expires_at*1000, lease_until*1000, attempts, dispatched, visit_digest
  FROM old_mail_jobs
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_mail_jobs.user_id;

CREATE TABLE expired_shortcut_keys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
INSERT INTO expired_shortcut_keys
  SELECT id, owner.account_id
  FROM old_expired_shortcut_keys
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_expired_shortcut_keys.user_id;

CREATE TABLE preview_release (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  generation TEXT NOT NULL CHECK(length(generation) > 0)
);
INSERT INTO preview_release
  SELECT id, generation
  FROM old_preview_release;

CREATE TABLE daily_campaigns (
  day TEXT NOT NULL,
  tag TEXT NOT NULL,
  views INTEGER NOT NULL,
  signups INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day,tag)
) WITHOUT ROWID;
INSERT INTO daily_campaigns
  SELECT day, tag, views, signups
  FROM old_daily_campaigns;

CREATE TABLE campaign_visits (
  digest TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  tag TEXT NOT NULL,
  converted INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  CHECK(converted IN (0,1)),
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO campaign_visits
  SELECT digest, day, tag, converted, expires_at*1000
  FROM old_campaign_visits;

CREATE TABLE daily_referrers (
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 253),
  hits INTEGER NOT NULL CHECK(hits > 0),
  PRIMARY KEY(day, source)
) WITHOUT ROWID;
INSERT INTO daily_referrers
  SELECT day, source, hits
  FROM old_daily_referrers;

CREATE TABLE "daily_usage" (
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web','mcp','telegram','whatsapp','discord','shortcuts')),
  did_read INTEGER NOT NULL DEFAULT 0 CHECK (did_read IN (0,1)),
  additions INTEGER NOT NULL DEFAULT 0 CHECK (additions >= 0),
  usd_ticks INTEGER NOT NULL DEFAULT 0 CHECK (usd_ticks >= 0),
  PRIMARY KEY (day, user_id, channel)
) WITHOUT ROWID;
INSERT INTO daily_usage
  SELECT day, owner.account_id, channel, did_read, additions, usd_ticks
  FROM old_daily_usage
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_daily_usage.user_id;

CREATE TABLE shortcut_leases (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  deadline INTEGER NOT NULL CHECK(typeof(deadline)='integer' AND deadline BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO shortcut_leases
  SELECT owner.account_id, claim_id, deadline
  FROM old_shortcut_leases
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_shortcut_leases.user_id;

CREATE TABLE calendar_months(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  PRIMARY KEY(user_id,month)
) WITHOUT ROWID;
INSERT INTO calendar_months
  SELECT owner.account_id, month
  FROM old_calendar_months
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_calendar_months.user_id;

CREATE TABLE "events" (
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  title TEXT NOT NULL,
  points INTEGER NOT NULL CHECK(typeof(points)='integer' AND points BETWEEN -999 AND 999),
  context TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>0),
  created_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY(user_id,id),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(updated_at)='integer' AND updated_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO events
  SELECT id, date, time, title, points, context, description, version, CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER), CAST(round(unixepoch(updated_at,'subsec')*1000) AS INTEGER), owner.account_id
  FROM old_events
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_events.user_id;

CREATE TABLE messenger_introductions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK(provider IN ('telegram','whatsapp','discord')),
  turn_id TEXT NOT NULL,
  answer_id TEXT,
  decision TEXT CHECK(decision IN ('confirm','cancel','replace','expired')),
  PRIMARY KEY(user_id,provider),
  CHECK((answer_id IS NULL) = (decision IS NULL))
) WITHOUT ROWID;
INSERT INTO messenger_introductions
  SELECT owner.account_id, provider, turn_id, answer_id, decision
  FROM old_messenger_introductions
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_messenger_introductions.user_id;

CREATE TABLE "account_emails" (
  user_id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  verified_at INTEGER,
  password_scheme TEXT NOT NULL CHECK(password_scheme='pbkdf2-hmac-v1'),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(verified_at IS NULL OR typeof(verified_at)='integer' AND verified_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO account_emails
  SELECT owner.account_id, email, password_hash, salt, created_at*1000, verified_at*1000, password_scheme
  FROM old_account_emails
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_account_emails.user_id;

CREATE TABLE messenger_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT CHECK(provider IN ('telegram','whatsapp','discord')),
  external_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','processing','done','failed','rejected')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  rate_admitted INTEGER NOT NULL DEFAULT 0,
  CHECK(provider IS NOT NULL OR (id GLOB '-[0-9]*' AND status IN ('done','rejected','failed') AND lease_until=0)),
  UNIQUE(provider,external_key),
  CHECK(typeof(lease_until)='integer' AND lease_until BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(updated_at)='integer' AND updated_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO messenger_deliveries
  SELECT id, provider, external_key, status, attempts, lease_until*1000, updated_at*1000, rate_admitted
  FROM old_messenger_deliveries;

CREATE TABLE "scoring_work" (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id TEXT NOT NULL UNIQUE REFERENCES messenger_deliveries(id),
  provider TEXT NOT NULL CHECK(provider IN ('telegram','discord','whatsapp')),
  generation TEXT NOT NULL,
  user_id TEXT,
  sender_id TEXT,
  payload TEXT,
  wake_after INTEGER NOT NULL,
  recoveries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK((completed_at IS NULL AND user_id IS NOT NULL AND sender_id IS NOT NULL AND payload IS NOT NULL)
     OR (completed_at IS NOT NULL AND user_id IS NULL AND sender_id IS NULL AND payload IS NULL)),
  CHECK(typeof(wake_after)='integer' AND wake_after BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(completed_at IS NULL OR typeof(completed_at)='integer' AND completed_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO scoring_work
  SELECT sequence, delivery_id, provider, generation, owner.account_id, sender_id, payload, wake_after*1000, recoveries, created_at*1000, completed_at*1000
  FROM old_scoring_work
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_scoring_work.user_id;
UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='old_scoring_work'),0))
 WHERE name='scoring_work';

CREATE TABLE "bot_threads" (
  id TEXT PRIMARY KEY NOT NULL,
  chat_id TEXT NOT NULL,
  language TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_empty INTEGER NOT NULL DEFAULT 1 CHECK(is_empty IN (0,1)),
  CHECK(typeof(updated_at)='integer' AND updated_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO bot_threads
  SELECT id, CASE WHEN chat_id='shortcut:'||user_id THEN 'shortcut:'||owner.account_id ELSE chat_id END, language, summary, CAST(round(unixepoch(updated_at,'subsec')*1000) AS INTEGER), owner.account_id, is_empty
  FROM old_bot_threads
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_bot_threads.user_id;

CREATE TABLE "bot_turns" (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  user_text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT '[]',
  reply TEXT,
  delivered INTEGER NOT NULL DEFAULT 0 CHECK(delivered IN (0,1)),
  created_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  thread_id TEXT,
  routing TEXT,
  memory_saved INTEGER NOT NULL DEFAULT 0 CHECK(memory_saved IN (0,1)),
  completed_at INTEGER,
  channel TEXT NOT NULL CHECK(channel IN ('telegram','whatsapp','discord','shortcuts')),
  delivery_id TEXT UNIQUE REFERENCES messenger_deliveries(id),
  keyed_shortcut INTEGER NOT NULL DEFAULT 0 CHECK(keyed_shortcut IN (0,1)),
 CHECK((channel='shortcuts' AND delivery_id IS NULL) OR (channel<>'shortcuts' AND keyed_shortcut=0)),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(completed_at IS NULL OR typeof(completed_at)='integer' AND completed_at BETWEEN -8640000000000000 AND 8640000000000000)
);
CREATE UNIQUE INDEX bot_turns_owner_id ON bot_turns(user_id,id);
INSERT INTO bot_turns
  SELECT sequence, id, CASE WHEN chat_id='shortcut:'||user_id THEN 'shortcut:'||owner.account_id ELSE chat_id END, owner.account_id, user_text, state, reply, delivered, CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER), thread_id, routing, memory_saved, completed_at*1000, channel, delivery_id, keyed_shortcut
  FROM old_bot_turns
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_bot_turns.user_id;
UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='old_bot_turns'),0))
 WHERE name='bot_turns';

CREATE TABLE "bot_operations" (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(length(operation)>0),
  arguments TEXT NOT NULL CHECK(json_valid(arguments)
    AND json_extract(arguments,'$.userId') IS user_id
    AND json_extract(arguments,'$.name') IS operation),
  result TEXT NOT NULL CHECK(json_valid(result)),
  created_at INTEGER NOT NULL DEFAULT (CAST(round(unixepoch('subsec')*1000) AS INTEGER)),
  FOREIGN KEY(user_id,turn_id) REFERENCES "bot_turns"(user_id,id) ON DELETE CASCADE,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO bot_operations
  SELECT id, owner.account_id, turn_id, operation, CASE
    WHEN owner.account_id=user_id THEN arguments
    WHEN instr(arguments,'{"userId":'||json_quote(user_id)||',')=1
    THEN '{"userId":'||json_quote(owner.account_id)||substr(arguments,11+length(json_quote(user_id)))
    END, result, CAST(round(unixepoch(created_at,'subsec')*1000) AS INTEGER)
  FROM old_bot_operations
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_bot_operations.user_id;

CREATE TABLE "browser_sessions" (
  cookie_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE CHECK(length(trim(user_id))>0),
  auth_method TEXT NOT NULL CHECK(auth_method IN ('email','telegram','whatsapp','discord')),
  sender_id TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(approved_at)='integer' AND approved_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO browser_sessions
  SELECT cookie_hash, owner.account_id, auth_method, sender_id, created_at*1000, approved_at*1000, expires_at*1000
  FROM old_browser_sessions
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_browser_sessions.user_id;

CREATE TABLE auth_requests (
  request_hash TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
  pending_until INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  sender_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata)),
  user_id TEXT,
  purpose TEXT NOT NULL DEFAULT 'login' CHECK(purpose IN ('login','link','reauth','unlink','bot-detach','bot-remove','bot-erase')),
  target_user_id TEXT,
  provider TEXT NOT NULL CHECK(provider IN ('telegram','whatsapp','discord')),
  cookie_hash TEXT UNIQUE,
  session_hash TEXT,
  merge_owner TEXT,
  choice TEXT CHECK(choice IN ('keepBot','keepWeb','bothFull','separate')),
  proof TEXT,
  claim_id TEXT UNIQUE,
  visit_digest TEXT,
  calendar_conflict INTEGER NOT NULL DEFAULT 0 CHECK(calendar_conflict IN (0,1)),
  CHECK((purpose='login')=(cookie_hash IS NOT NULL)),
  CHECK(status<>'approved' OR (approved_at IS NOT NULL AND user_id IS NOT NULL)),
  CHECK(typeof(pending_until)='integer' AND pending_until BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(typeof(created_at)='integer' AND created_at BETWEEN -8640000000000000 AND 8640000000000000),
  CHECK(approved_at IS NULL OR typeof(approved_at)='integer' AND approved_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO auth_requests
  SELECT request_hash, status, pending_until*1000, expires_at*1000, created_at*1000, approved_at*1000, sender_id, metadata, owner.account_id, purpose, target.account_id, provider, cookie_hash, session_hash, merging.account_id, choice, proof, claim_id, visit_digest, calendar_conflict
  FROM old_auth_requests
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_auth_requests.user_id
  LEFT JOIN account_rekey AS target ON target.previous_id=old_auth_requests.target_user_id
  LEFT JOIN account_rekey AS merging ON merging.previous_id=old_auth_requests.merge_owner;

CREATE TABLE identity_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cookie_hash TEXT NOT NULL REFERENCES browser_sessions(cookie_hash) ON DELETE CASCADE,
  email TEXT NOT NULL,
  target TEXT,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  CHECK(typeof(expires_at)='integer' AND expires_at BETWEEN -8640000000000000 AND 8640000000000000)
);
INSERT INTO identity_approvals
  SELECT id, owner.account_id, cookie_hash, email, target, expires_at*1000, attempts
  FROM old_identity_approvals
  LEFT JOIN account_rekey AS owner ON owner.previous_id=old_identity_approvals.user_id;

-- SELECTs above are one-to-one (unique previous_id). Do not retire
-- the mapping if a concurrently removed account or any FK was missed.
INSERT INTO rekey_check SELECT (SELECT count(*) FROM users)=(SELECT count(*) FROM account_rekey);
INSERT INTO rekey_check SELECT NOT EXISTS (SELECT 1 FROM pragma_foreign_key_check);
DROP TABLE rekey_check;
DROP TABLE account_rekey;

DROP TABLE old_identity_approvals;
DROP TABLE old_auth_requests;
DROP TABLE old_browser_sessions;
DROP TABLE old_bot_operations;
DROP TABLE old_bot_turns;
DROP TABLE old_bot_threads;
DROP TABLE old_scoring_work;
DROP TABLE old_messenger_deliveries;
DROP TABLE old_account_emails;
DROP TABLE old_messenger_introductions;
DROP TABLE old_events;
DROP TABLE old_calendar_months;
DROP TABLE old_shortcut_leases;
DROP TABLE old_daily_usage;
DROP TABLE old_daily_referrers;
DROP TABLE old_campaign_visits;
DROP TABLE old_daily_campaigns;
DROP TABLE old_preview_release;
DROP TABLE old_expired_shortcut_keys;
DROP TABLE old_mail_jobs;
DROP TABLE old_shortcut_tokens;
DROP TABLE old_email_challenges;
DROP TABLE old_user_daily_summaries;
DROP TABLE old_request_limits;
DROP TABLE old_local_email_preview;
DROP TABLE old_oauth_tokens;
DROP TABLE old_oauth_grants;
DROP TABLE old_oauth_codes;
DROP TABLE old_oauth_clients;
DROP TABLE old_linked_accounts;
DROP TABLE old_mcp_tokens;
DROP TABLE old_user_rubrics;
DROP TABLE old_users;
CREATE INDEX mcp_tokens_user ON mcp_tokens(user_id,created_at);
CREATE INDEX request_limits_expiry ON request_limits(reset_at);
CREATE INDEX oauth_tokens_expiry ON oauth_tokens(expires_at);
CREATE INDEX oauth_codes_expiry ON oauth_codes(expires_at);
CREATE INDEX oauth_codes_user ON oauth_codes(user_id);
CREATE INDEX oauth_grants_user_revoked_created_id
  ON oauth_grants(user_id, revoked, created_at DESC, id DESC);
CREATE INDEX email_challenges_expiry ON email_challenges(expires_at);
CREATE INDEX email_challenges_user_active
  ON email_challenges(user_id)
  WHERE user_id IS NOT NULL AND used_at IS NULL;
CREATE INDEX email_challenges_email ON email_challenges(email);
CREATE INDEX email_challenges_user
  ON email_challenges(user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX mail_jobs_owner ON mail_jobs(user_id);
CREATE INDEX mail_jobs_email ON mail_jobs(email);
CREATE INDEX mail_jobs_expiry ON mail_jobs(expires_at);
CREATE INDEX mail_jobs_recovery ON mail_jobs(dispatched, lease_until);
CREATE INDEX expired_shortcut_owner ON expired_shortcut_keys(user_id);
CREATE INDEX campaign_visits_expiry ON campaign_visits(expires_at);
CREATE INDEX daily_usage_user ON daily_usage(user_id);
CREATE INDEX shortcut_lease_expiry ON shortcut_leases(deadline);
CREATE INDEX local_preview_expiry ON local_email_preview(created_at);
CREATE INDEX events_user_date_time_id ON events(user_id,date DESC,time DESC,id DESC);
-- A settled legacy digest without a retained turn has no trustworthy
-- provider. Keep its original expiry. A verified redelivery can bind it
-- before the unique key check, but cannot create or reopen the old job.
CREATE UNIQUE INDEX unresolved_receipts ON messenger_deliveries(external_key) WHERE provider IS NULL;
CREATE TRIGGER resolve_receipt BEFORE INSERT ON messenger_deliveries
WHEN NEW.provider IN ('discord','whatsapp') BEGIN
  UPDATE messenger_deliveries SET provider=NEW.provider
    WHERE provider IS NULL AND external_key=NEW.external_key;
END;
CREATE INDEX messenger_deliveries_settled_expiry ON messenger_deliveries(updated_at,status)
 WHERE status IN ('done','failed','rejected');
CREATE INDEX delivery_abandoned ON messenger_deliveries(updated_at,status)
 WHERE status IN ('received','processing');
CREATE INDEX scoring_pending ON scoring_work(user_id,sequence) WHERE completed_at IS NULL;
CREATE INDEX scoring_expiry ON scoring_work(completed_at,created_at);
CREATE INDEX scoring_recovery ON scoring_work(generation,wake_after) WHERE completed_at IS NULL AND recoveries<3;
CREATE INDEX scoring_sender ON scoring_work(sender_id) WHERE completed_at IS NULL;
CREATE INDEX bot_operations_user ON bot_operations(user_id,turn_id);
CREATE INDEX bot_threads_user_chat_order ON bot_threads(user_id,chat_id,updated_at DESC,id DESC);
CREATE INDEX bot_turns_user_thread ON bot_turns(user_id,thread_id,sequence DESC);
CREATE INDEX bot_turns_expiry ON bot_turns(completed_at);
CREATE INDEX empty_threads ON bot_threads(updated_at,id) WHERE is_empty=1;
CREATE INDEX unlinked_age ON bot_turns(thread_id,coalesce(completed_at,created_at),id)
  WHERE thread_id IS NULL;
CREATE INDEX browser_sessions_expiry ON browser_sessions(expires_at);
CREATE INDEX browser_sessions_user ON browser_sessions(user_id);
CREATE INDEX auth_requests_expiry ON auth_requests(expires_at);
CREATE INDEX auth_requests_user ON auth_requests(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX auth_requests_target ON auth_requests(target_user_id) WHERE target_user_id IS NOT NULL;
CREATE INDEX auth_requests_sender ON auth_requests(sender_id,created_at DESC,request_hash DESC) WHERE sender_id IS NOT NULL;
CREATE INDEX auth_requests_merge ON auth_requests(merge_owner) WHERE merge_owner IS NOT NULL;
CREATE INDEX auth_requests_session ON auth_requests(session_hash) WHERE session_hash IS NOT NULL;
CREATE INDEX identity_approval_owner ON identity_approvals(user_id);
CREATE INDEX identity_approval_cookie ON identity_approvals(cookie_hash);
CREATE INDEX identity_approval_expiry ON identity_approvals(expires_at);

CREATE TRIGGER remove_expired_keys BEFORE DELETE ON users BEGIN
  DELETE FROM expired_shortcut_keys WHERE user_id=OLD.id;
END;

CREATE TRIGGER campaign_view AFTER INSERT ON campaign_visits BEGIN
  INSERT INTO daily_campaigns(day,tag,views) VALUES(NEW.day,NEW.tag,1)
  ON CONFLICT(day,tag) DO UPDATE SET views=views+1;
END;

CREATE TRIGGER respect_shortcut_leases BEFORE INSERT ON request_limits
WHEN NEW.key GLOB 'shortcut-inflight:*' AND (
  NOT EXISTS (SELECT 1 FROM users WHERE id=substr(NEW.key,19)) OR
  EXISTS (SELECT 1 FROM shortcut_leases WHERE user_id=substr(NEW.key,19)
    AND deadline>unixepoch('subsec')*1000)
)
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER require_mail_owner BEFORE INSERT ON mail_jobs
WHEN NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER month_open AFTER INSERT ON user_daily_summaries BEGIN
  INSERT INTO calendar_months(user_id,month) VALUES(NEW.user_id,substr(NEW.date,1,7))
    ON CONFLICT(user_id,month) DO NOTHING;
END;

CREATE TRIGGER month_close AFTER DELETE ON user_daily_summaries BEGIN
  DELETE FROM calendar_months WHERE user_id=OLD.user_id AND month=substr(OLD.date,1,7)
    AND NOT EXISTS (SELECT 1 FROM user_daily_summaries
      WHERE user_id=OLD.user_id AND date BETWEEN substr(OLD.date,1,7)||'-01' AND substr(OLD.date,1,7)||'-31');
END;

CREATE TRIGGER events_revision_insert AFTER INSERT ON events BEGIN
  UPDATE users SET calendar_revision=calendar_revision+1 WHERE id=NEW.user_id;
END;

CREATE TRIGGER events_revision_update AFTER UPDATE ON events BEGIN
  UPDATE users SET calendar_revision=calendar_revision+1 WHERE id IN (OLD.user_id,NEW.user_id);
END;

CREATE TRIGGER events_revision_delete AFTER DELETE ON events BEGIN
  UPDATE users SET calendar_revision=calendar_revision+1 WHERE id=OLD.user_id;
END;

CREATE TRIGGER events_summary_insert AFTER INSERT ON events BEGIN
  INSERT INTO user_daily_summaries(user_id,date,points,count) VALUES(NEW.user_id,NEW.date,NEW.points,1)
  ON CONFLICT(user_id,date) DO UPDATE SET points=points+excluded.points,count=count+1;
END;

CREATE TRIGGER events_summary_delete AFTER DELETE ON events BEGIN
  DELETE FROM user_daily_summaries WHERE user_id=OLD.user_id AND date=OLD.date AND count=1;
  UPDATE user_daily_summaries SET points=points-OLD.points,count=count-1
    WHERE user_id=OLD.user_id AND date=OLD.date;
END;

CREATE TRIGGER events_daily_summary_update_points AFTER UPDATE OF points ON events
WHEN OLD.user_id=NEW.user_id AND OLD.date=NEW.date AND OLD.points<>NEW.points BEGIN
  UPDATE user_daily_summaries SET points=points+NEW.points-OLD.points
    WHERE user_id=NEW.user_id AND date=NEW.date;
END;

CREATE TRIGGER events_daily_summary_update_move AFTER UPDATE OF user_id,date ON events
WHEN OLD.user_id<>NEW.user_id OR OLD.date<>NEW.date BEGIN
  -- Materialize the destination first so moving a lone day inside a month keeps its membership.
  INSERT INTO user_daily_summaries(user_id,date,points,count) VALUES(NEW.user_id,NEW.date,NEW.points,1)
  ON CONFLICT(user_id,date) DO UPDATE SET points=points+excluded.points,count=count+1;
  DELETE FROM user_daily_summaries WHERE user_id=OLD.user_id AND date=OLD.date AND count=1;
  UPDATE user_daily_summaries SET points=points-OLD.points,count=count-1
    WHERE user_id=OLD.user_id AND date=OLD.date;
END;

CREATE TRIGGER abandoned_scoring AFTER UPDATE OF completed_at ON scoring_work
WHEN NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL BEGIN
  UPDATE messenger_deliveries SET status='failed',lease_until=0,updated_at=NEW.completed_at
    WHERE id=NEW.delivery_id AND status='processing';
END;

CREATE TRIGGER delivered_turn_expiry AFTER UPDATE OF delivered ON bot_turns
WHEN NEW.delivered=1 AND NEW.completed_at IS NULL BEGIN
  UPDATE bot_turns SET completed_at=CAST(round(unixepoch('subsec')*1000) AS INTEGER) WHERE id=NEW.id;
END;

CREATE TRIGGER failed_turn_expiry AFTER UPDATE OF status ON messenger_deliveries
WHEN NEW.status='failed' BEGIN
  UPDATE bot_turns SET completed_at=CAST(round(unixepoch('subsec')*1000) AS INTEGER) WHERE delivery_id=NEW.id AND completed_at IS NULL;
END;

CREATE TRIGGER expire_turn_receipts AFTER DELETE ON bot_turns WHEN OLD.keyed_shortcut=1 BEGIN
  INSERT OR IGNORE INTO expired_shortcut_keys(id,user_id)
    SELECT OLD.id,OLD.user_id WHERE EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id);
END;

CREATE TRIGGER mark_thread_insert AFTER INSERT ON bot_turns WHEN NEW.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
END;

CREATE TRIGGER mark_thread_change AFTER UPDATE OF thread_id ON bot_turns WHEN OLD.thread_id IS NOT NEW.thread_id BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;

CREATE TRIGGER mark_thread_delete AFTER DELETE ON bot_turns WHEN OLD.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;

CREATE TRIGGER clear_orphaned_threads BEFORE DELETE ON bot_threads BEGIN
  UPDATE bot_turns SET thread_id=NULL,routing=NULL WHERE thread_id=OLD.id AND user_id=OLD.user_id;
END;

CREATE TRIGGER cancel_unlink AFTER DELETE ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') BEGIN
  UPDATE scoring_work SET completed_at=CAST(round(unixepoch('subsec')*1000) AS INTEGER),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND provider=OLD.provider;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;

CREATE TRIGGER cancel_move AFTER UPDATE OF user_id ON linked_accounts
WHEN OLD.provider IN ('telegram','whatsapp','discord') AND OLD.user_id<>NEW.user_id BEGIN
  UPDATE scoring_work SET completed_at=CAST(round(unixepoch('subsec')*1000) AS INTEGER),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL
    AND provider=OLD.provider;
  UPDATE messenger_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND provider=OLD.provider AND answer_id IS NULL;
END;

CREATE TRIGGER login_handoff AFTER UPDATE OF status ON auth_requests
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.purpose='login' BEGIN
  INSERT INTO browser_sessions(cookie_hash,user_id,auth_method,sender_id,created_at,approved_at,expires_at)
  VALUES(NEW.cookie_hash,NEW.user_id,NEW.provider,NEW.sender_id,NEW.created_at,NEW.approved_at,NEW.expires_at);
  UPDATE auth_requests SET expires_at=pending_until WHERE request_hash=NEW.request_hash;
END;

CREATE TRIGGER invalidate_dependent_requests AFTER DELETE ON browser_sessions BEGIN
  DELETE FROM auth_requests WHERE session_hash=OLD.cookie_hash OR cookie_hash=OLD.cookie_hash;
END;

CREATE TRIGGER protect_messenger_link BEFORE UPDATE OF status ON auth_requests
WHEN NEW.purpose='link' AND NEW.status='approved' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM linked_accounts WHERE provider=NEW.provider AND provider_id=NEW.sender_id AND user_id!=NEW.user_id)
 THEN RAISE(ABORT,'Messenger account is already linked') END;
END;

CREATE TRIGGER invalidate_email_approvals_after_change AFTER UPDATE OF email,user_id ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id AND kind NOT IN ('changed','removed');
  DELETE FROM mail_jobs WHERE user_id IS NULL AND email = OLD.email AND kind IN ('register','reset');
END;

CREATE TRIGGER invalidate_email_approvals_after_removal AFTER DELETE ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id AND kind NOT IN ('changed','removed');
  DELETE FROM mail_jobs WHERE user_id IS NULL AND email = OLD.email AND kind IN ('register','reset');
END;
