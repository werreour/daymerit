DROP TABLE exclude_tutorial;
-- Retire only after all profile/calendar readers and writers use the expanded schema.
DROP TRIGGER legacy_calendar_edit;
DROP TRIGGER mirror_calendar_edit;
DROP TRIGGER legacy_target_add;
DROP TRIGGER legacy_target_edit;
DROP TRIGGER legacy_target_delete;
DROP TRIGGER mirror_target_edit;
DROP TRIGGER mirror_revision;
DROP TRIGGER mirror_first_revision;
DROP TRIGGER initialize_revision;
DROP TRIGGER allow_legacy_revision;
DROP TRIGGER clean_old_revision;
ALTER TABLE users DROP COLUMN calendar_format;
DROP TABLE user_targets;

CREATE TABLE events_next (
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  title TEXT NOT NULL,
  points INTEGER NOT NULL CHECK(typeof(points)='integer' AND points BETWEEN -999 AND 999),
  context TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY(user_id,id)
);
INSERT INTO events_next SELECT id,date,time,title,points,context,description,version,created_at,updated_at,user_id FROM events;
DROP TABLE events;
ALTER TABLE events_next RENAME TO events;
CREATE INDEX events_user_date_time_id ON events(user_id,date DESC,time DESC,id DESC);
DROP TABLE user_revisions;
DROP TABLE user_monthly_summaries;

-- Rebuild from authoritative events without incrementing account revisions.
DELETE FROM user_daily_summaries;
DELETE FROM calendar_months;
INSERT INTO user_daily_summaries(user_id,date,points,count)
  SELECT user_id,date,sum(points),count(*) FROM events GROUP BY user_id,date;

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
