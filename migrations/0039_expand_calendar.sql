-- Expand first. Reads by both generations stay consistent until the next cutover.
ALTER TABLE users ADD COLUMN date_format TEXT;
ALTER TABLE users ADD COLUMN time_format TEXT;
ALTER TABLE users ADD COLUMN week_start TEXT CHECK (
  (date_format IS NULL AND time_format IS NULL AND week_start IS NULL) OR
  (date_format IS NOT NULL AND time_format IS NOT NULL AND week_start IS NOT NULL
   AND date_format IN ('dmy','mdy','ymd') AND time_format IN ('12h','24h') AND week_start IN ('monday','sunday'))
);
ALTER TABLE users ADD COLUMN calendar_revision INTEGER NOT NULL DEFAULT 1
  CHECK(typeof(calendar_revision)='integer' AND calendar_revision>0);
ALTER TABLE users ADD COLUMN target_period TEXT;
ALTER TABLE users ADD COLUMN target_hundredths INTEGER CHECK (
  (target_period IS NULL AND target_hundredths IS NULL) OR
  (target_period IS NOT NULL AND target_period IN ('day','week','month')
   AND typeof(target_hundredths)='integer' AND target_hundredths BETWEEN 1 AND 10000000)
);

-- Refuse to round away user data or silently lose an orphaned revision.
CREATE TABLE calendar_conversion_check (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO calendar_conversion_check SELECT
  NOT EXISTS(SELECT 1 FROM user_targets WHERE points<>round(points*100)/100.0)
  AND NOT EXISTS(SELECT 1 FROM user_revisions r WHERE NOT EXISTS(SELECT 1 FROM users WHERE id=r.user_id));
DROP TABLE calendar_conversion_check;

UPDATE users SET
  date_format=json_extract(calendar_format,'$.date'),
  time_format=json_extract(calendar_format,'$.time'),
  week_start=json_extract(calendar_format,'$.weekStart'),
  calendar_revision=coalesce((SELECT version FROM user_revisions WHERE user_id=users.id),1),
  (target_period,target_hundredths)=(SELECT period,round(points*100) FROM user_targets WHERE user_id=users.id);

CREATE TABLE calendar_months(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  PRIMARY KEY(user_id,month)
) WITHOUT ROWID;
INSERT OR IGNORE INTO calendar_months SELECT user_id,substr(date,1,7) FROM user_daily_summaries;

CREATE TRIGGER month_open AFTER INSERT ON user_daily_summaries BEGIN
  INSERT INTO calendar_months(user_id,month) VALUES(NEW.user_id,substr(NEW.date,1,7))
    ON CONFLICT(user_id,month) DO NOTHING;
END;
CREATE TRIGGER month_close AFTER DELETE ON user_daily_summaries BEGIN
  DELETE FROM calendar_months WHERE user_id=OLD.user_id AND month=substr(OLD.date,1,7)
    AND NOT EXISTS (SELECT 1 FROM user_daily_summaries
      WHERE user_id=OLD.user_id AND date BETWEEN substr(OLD.date,1,7)||'-01' AND substr(OLD.date,1,7)||'-31');
END;

CREATE TRIGGER legacy_calendar_edit AFTER UPDATE OF calendar_format ON users
WHEN NEW.calendar_format IS NOT OLD.calendar_format BEGIN
  UPDATE users SET date_format=json_extract(NEW.calendar_format,'$.date'),
    time_format=json_extract(NEW.calendar_format,'$.time'),week_start=json_extract(NEW.calendar_format,'$.weekStart')
    WHERE id=NEW.id;
END;
CREATE TRIGGER mirror_calendar_edit AFTER UPDATE OF date_format,time_format,week_start ON users
WHEN NEW.date_format IS NOT json_extract(NEW.calendar_format,'$.date')
 OR NEW.time_format IS NOT json_extract(NEW.calendar_format,'$.time')
 OR NEW.week_start IS NOT json_extract(NEW.calendar_format,'$.weekStart') BEGIN
  UPDATE users SET calendar_format=CASE WHEN NEW.date_format IS NOT NULL THEN
    json_object('date',NEW.date_format,'time',NEW.time_format,'weekStart',NEW.week_start) END WHERE id=NEW.id;
END;
CREATE TRIGGER legacy_target_add AFTER INSERT ON user_targets BEGIN
  UPDATE users SET target_period=NEW.period,target_hundredths=round(NEW.points*100) WHERE id=NEW.user_id;
END;
CREATE TRIGGER legacy_target_edit AFTER UPDATE ON user_targets BEGIN
  UPDATE users SET target_period=NEW.period,target_hundredths=round(NEW.points*100) WHERE id=NEW.user_id;
END;
CREATE TRIGGER legacy_target_delete AFTER DELETE ON user_targets BEGIN
  UPDATE users SET target_period=NULL,target_hundredths=NULL WHERE id=OLD.user_id;
END;
CREATE TRIGGER mirror_target_edit AFTER UPDATE OF target_period,target_hundredths ON users BEGIN
  DELETE FROM user_targets WHERE user_id=NEW.id AND NEW.target_period IS NULL;
  INSERT INTO user_targets(user_id,period,points)
    SELECT NEW.id,NEW.target_period,NEW.target_hundredths/100.0 WHERE NEW.target_period IS NOT NULL
    ON CONFLICT(user_id) DO UPDATE SET period=excluded.period,points=excluded.points
    WHERE period<>excluded.period OR points<>excluded.points;
END;
CREATE TRIGGER mirror_revision AFTER UPDATE ON user_revisions BEGIN
  UPDATE users SET calendar_revision=NEW.version WHERE id=NEW.user_id;
END;
CREATE TRIGGER mirror_first_revision AFTER INSERT ON user_revisions BEGIN
  UPDATE users SET calendar_revision=NEW.version WHERE id=NEW.user_id;
END;
CREATE TRIGGER initialize_revision AFTER INSERT ON users BEGIN
  INSERT INTO user_revisions(user_id) VALUES(NEW.id);
END;
CREATE TRIGGER allow_legacy_revision BEFORE INSERT ON user_revisions
WHEN NEW.version=1 AND EXISTS(SELECT 1 FROM user_revisions WHERE user_id=NEW.user_id) BEGIN
  SELECT RAISE(IGNORE);
END;
DROP TRIGGER events_revision_insert;
DROP TRIGGER events_revision_update;
DROP TRIGGER events_revision_delete;
CREATE TRIGGER events_revision_insert AFTER INSERT ON events BEGIN
  UPDATE user_revisions SET version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER events_revision_update AFTER UPDATE ON events BEGIN
  UPDATE user_revisions SET version=version+1 WHERE user_id IN (NEW.user_id,OLD.user_id);
END;
CREATE TRIGGER events_revision_delete AFTER DELETE ON events BEGIN
  UPDATE user_revisions SET version=version+1 WHERE user_id=OLD.user_id;
END;
INSERT OR IGNORE INTO user_revisions(user_id) SELECT id FROM users;
CREATE TRIGGER clean_old_revision AFTER DELETE ON users BEGIN
  DELETE FROM user_revisions WHERE user_id=OLD.id;
END;

-- Private Deploy inputs. The exclusion request is consumed by one statement
-- before cutover. Its credentials and quota keys never enter migration text.
CREATE TABLE exclude_tutorial (
  account TEXT PRIMARY KEY NOT NULL,
  address TEXT NOT NULL,
  counters TEXT NOT NULL CHECK(json_valid(counters) AND json_type(counters)='array')
);
CREATE TRIGGER verify_tutorial BEFORE INSERT ON exclude_tutorial BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.account)
    AND NOT EXISTS(SELECT 1 FROM account_emails WHERE user_id=NEW.account OR email=NEW.address)
    THEN RAISE(IGNORE) END;
  SELECT CASE WHEN NOT EXISTS(
    SELECT 1 FROM account_emails JOIN users ON users.id=account_emails.user_id
    WHERE user_id=NEW.account AND email=NEW.address AND password_scheme='legacy-scrypt'
  ) OR EXISTS(
    SELECT 1 FROM account_emails WHERE password_scheme IS NOT 'pbkdf2-hmac-v1' AND user_id<>NEW.account
  ) THEN RAISE(ABORT,'Credential conversion requires review') END;
  -- Turn deletion must never cascade into another account's receipt.
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM bot_turns t JOIN bot_operations o ON o.turn_id=t.id
    WHERE t.user_id=NEW.account AND json_extract(o.arguments,'$.userId') IS NOT NEW.account
  ) THEN RAISE(ABORT,'Receipt owner mismatch') END;
END;
CREATE TRIGGER remove_tutorial AFTER INSERT ON exclude_tutorial BEGIN
  DELETE FROM request_limits WHERE key IN (SELECT value FROM json_each(NEW.counters));
  DELETE FROM request_limits WHERE key='shortcut-inflight:'||NEW.account;
  DELETE FROM mail_jobs WHERE user_id=NEW.account;
  DELETE FROM identity_approvals WHERE user_id=NEW.account;
  DELETE FROM email_challenges WHERE user_id=NEW.account OR
    (user_id IS NULL AND email=NEW.address AND purpose='register');
  DELETE FROM browser_sessions WHERE user_id=NEW.account OR target_user_id=NEW.account
    OR (CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.mergeOwner') END)=NEW.account
    OR (CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.session') END) IN
      (SELECT cookie_hash FROM browser_sessions WHERE user_id=NEW.account)
    OR (user_id IS NULL AND telegram_user_id IN
      (SELECT provider_id FROM linked_accounts WHERE user_id=NEW.account));
  DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE user_id=NEW.account);
  DELETE FROM oauth_grants WHERE user_id=NEW.account;
  DELETE FROM oauth_codes WHERE user_id=NEW.account;
  DELETE FROM mcp_tokens WHERE user_id=NEW.account;
  UPDATE scoring_work SET completed_at=coalesce(completed_at,unixepoch()),user_id=NULL,sender_id=NULL,payload=NULL
    WHERE user_id=NEW.account;
  DELETE FROM linked_accounts WHERE user_id=NEW.account;
  DELETE FROM account_emails WHERE user_id=NEW.account;
  DELETE FROM bot_operations WHERE json_extract(arguments,'$.userId')=NEW.account;
  DELETE FROM bot_turns WHERE user_id=NEW.account;
  DELETE FROM bot_threads WHERE user_id=NEW.account;
  DELETE FROM events WHERE user_id=NEW.account;
  DELETE FROM user_daily_summaries WHERE user_id=NEW.account;
  DELETE FROM user_monthly_summaries WHERE user_id=NEW.account;
  DELETE FROM user_rubrics WHERE user_id=NEW.account;
  DELETE FROM users WHERE id=NEW.account;
  DELETE FROM exclude_tutorial WHERE account=NEW.account;
END;

CREATE TABLE installation_upgrade (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  bot_id TEXT NOT NULL CHECK(length(bot_id)>0 AND bot_id NOT GLOB '*[^0-9]*'),
  previous_stats_id TEXT,
  next_stats_id TEXT,
  CHECK((previous_stats_id IS NULL)=(next_stats_id IS NULL))
);
