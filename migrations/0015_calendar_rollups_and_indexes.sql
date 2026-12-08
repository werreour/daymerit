-- Materialized per-user daily and monthly calendar rollups with transaction-local
-- maintenance triggers, canonical keyset event index, and targeted auth/session indexes.

CREATE TABLE user_daily_summaries (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  points INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (user_id, date)
) WITHOUT ROWID;

CREATE TABLE user_monthly_summaries (
  user_id TEXT NOT NULL,
  month TEXT NOT NULL,
  points INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (user_id, month)
) WITHOUT ROWID;

INSERT INTO user_daily_summaries(user_id, date, points, count)
SELECT user_id, date, SUM(points), COUNT(*)
FROM events
GROUP BY user_id, date;

INSERT INTO user_monthly_summaries(user_id, month, points, count)
SELECT user_id, substr(date, 1, 7), SUM(points), SUM(count)
FROM user_daily_summaries
GROUP BY user_id, substr(date, 1, 7);

CREATE TRIGGER events_summary_insert AFTER INSERT ON events BEGIN
  INSERT INTO user_daily_summaries(user_id, date, points, count)
  VALUES(NEW.user_id, NEW.date, NEW.points, 1)
  ON CONFLICT(user_id, date) DO UPDATE SET
    points = points + excluded.points,
    count = count + 1;

  INSERT INTO user_monthly_summaries(user_id, month, points, count)
  VALUES(NEW.user_id, substr(NEW.date, 1, 7), NEW.points, 1)
  ON CONFLICT(user_id, month) DO UPDATE SET
    points = points + excluded.points,
    count = count + 1;
END;

CREATE TRIGGER events_summary_delete AFTER DELETE ON events BEGIN
  DELETE FROM user_daily_summaries
  WHERE user_id = OLD.user_id AND date = OLD.date AND count <= 1;

  UPDATE user_daily_summaries
  SET points = points - OLD.points, count = count - 1
  WHERE user_id = OLD.user_id AND date = OLD.date AND count > 1;

  DELETE FROM user_monthly_summaries
  WHERE user_id = OLD.user_id AND month = substr(OLD.date, 1, 7) AND count <= 1;

  UPDATE user_monthly_summaries
  SET points = points - OLD.points, count = count - 1
  WHERE user_id = OLD.user_id AND month = substr(OLD.date, 1, 7) AND count > 1;
END;

CREATE TRIGGER events_daily_summary_update_points
AFTER UPDATE OF points ON events
WHEN OLD.user_id = NEW.user_id AND OLD.date = NEW.date AND OLD.points != NEW.points
BEGIN
  UPDATE user_daily_summaries
  SET points = points + (NEW.points - OLD.points)
  WHERE user_id = NEW.user_id AND date = NEW.date;
END;

CREATE TRIGGER events_daily_summary_update_move
AFTER UPDATE OF user_id, date ON events
WHEN OLD.user_id != NEW.user_id OR OLD.date != NEW.date
BEGIN
  DELETE FROM user_daily_summaries
  WHERE user_id = OLD.user_id AND date = OLD.date AND count <= 1;

  UPDATE user_daily_summaries
  SET points = points - OLD.points, count = count - 1
  WHERE user_id = OLD.user_id AND date = OLD.date AND count > 1;

  INSERT INTO user_daily_summaries(user_id, date, points, count)
  VALUES(NEW.user_id, NEW.date, NEW.points, 1)
  ON CONFLICT(user_id, date) DO UPDATE SET
    points = points + excluded.points,
    count = count + 1;
END;

CREATE TRIGGER events_monthly_summary_update_points
AFTER UPDATE OF points ON events
WHEN OLD.user_id = NEW.user_id
  AND substr(OLD.date, 1, 7) = substr(NEW.date, 1, 7)
  AND OLD.points != NEW.points
BEGIN
  UPDATE user_monthly_summaries
  SET points = points + (NEW.points - OLD.points)
  WHERE user_id = NEW.user_id AND month = substr(NEW.date, 1, 7);
END;

CREATE TRIGGER events_monthly_summary_update_move
AFTER UPDATE OF user_id, date ON events
WHEN OLD.user_id != NEW.user_id OR substr(OLD.date, 1, 7) != substr(NEW.date, 1, 7)
BEGIN
  DELETE FROM user_monthly_summaries
  WHERE user_id = OLD.user_id AND month = substr(OLD.date, 1, 7) AND count <= 1;

  UPDATE user_monthly_summaries
  SET points = points - OLD.points, count = count - 1
  WHERE user_id = OLD.user_id AND month = substr(OLD.date, 1, 7) AND count > 1;

  INSERT INTO user_monthly_summaries(user_id, month, points, count)
  VALUES(NEW.user_id, substr(NEW.date, 1, 7), NEW.points, 1)
  ON CONFLICT(user_id, month) DO UPDATE SET
    points = points + excluded.points,
    count = count + 1;
END;

-- Canonical keyset index replaces legacy single-user and created_at-interleaved indexes.
CREATE INDEX events_user_date_time_id ON events(user_id, date DESC, time DESC, id DESC);
DROP INDEX IF EXISTS events_date_time;
DROP INDEX IF EXISTS events_user_date;

-- Drop redundant/unused single-user bot indexes superseded by user-scoped indexes.
DROP INDEX IF EXISTS bot_threads_chat;
DROP INDEX IF EXISTS bot_threads_chat_order;
DROP INDEX IF EXISTS bot_turns_chat;
DROP INDEX IF EXISTS bot_turns_chat_order;
DROP INDEX IF EXISTS bot_turns_thread;

-- Targeted indexes for session cleanup, account adoption, and password recovery.
CREATE INDEX browser_sessions_user
  ON browser_sessions(user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX browser_sessions_target_user
  ON browser_sessions(target_user_id)
  WHERE target_user_id IS NOT NULL;
CREATE INDEX browser_sessions_telegram_pending
  ON browser_sessions(telegram_user_id)
  WHERE user_id IS NULL AND telegram_user_id IS NOT NULL;
CREATE INDEX oauth_codes_user ON oauth_codes(user_id);
CREATE INDEX email_challenges_user_active
  ON email_challenges(user_id)
  WHERE user_id IS NOT NULL AND used_at IS NULL;
