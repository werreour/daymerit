-- 1) Scope events primary key to (user_id, id) via safe in-place table rebuild,
--    preserving all existing rows, IDs, defaults, check constraints, indexes, and triggers.
-- 2) Extend active oauth_grants index with id DESC for deterministic keyset pagination.
-- 3) Extend bot_threads index with id DESC to eliminate temp B-tree tie-break sorting.

CREATE TABLE events_new (
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  title TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points BETWEEN -999 AND 999),
  context TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id TEXT NOT NULL DEFAULT 'legacy',
  PRIMARY KEY (user_id, id)
);

INSERT INTO events_new (
  id,
  date,
  time,
  title,
  points,
  context,
  description,
  version,
  created_at,
  updated_at,
  user_id
)
SELECT
  id,
  date,
  time,
  title,
  points,
  context,
  description,
  version,
  created_at,
  updated_at,
  user_id
FROM events;

DROP TABLE events;
ALTER TABLE events_new RENAME TO events;

CREATE INDEX events_user_date_time_id ON events(user_id, date DESC, time DESC, id DESC);

CREATE TRIGGER events_revision_insert AFTER INSERT ON events BEGIN
  INSERT INTO user_revisions(user_id, version) VALUES(NEW.user_id, 1)
  ON CONFLICT(user_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER events_revision_update AFTER UPDATE ON events BEGIN
  INSERT INTO user_revisions(user_id, version) VALUES(OLD.user_id, 1)
  ON CONFLICT(user_id) DO UPDATE SET version = version + 1;
  INSERT INTO user_revisions(user_id, version) SELECT NEW.user_id, 1 WHERE NEW.user_id != OLD.user_id
  ON CONFLICT(user_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER events_revision_delete AFTER DELETE ON events BEGIN
  INSERT INTO user_revisions(user_id, version) VALUES(OLD.user_id, 1)
  ON CONFLICT(user_id) DO UPDATE SET version = version + 1;
END;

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

CREATE INDEX oauth_grants_user_revoked_created_id
  ON oauth_grants(user_id, revoked, created_at DESC, id DESC);
DROP INDEX IF EXISTS oauth_grants_user_revoked_created;

CREATE INDEX bot_threads_user_chat_order
  ON bot_threads(user_id, chat_id, updated_at DESC, id DESC);
DROP INDEX IF EXISTS bot_threads_user_chat;
