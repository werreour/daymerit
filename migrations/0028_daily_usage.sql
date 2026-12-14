-- Reporting only. This flag never grants access or changes authentication.
ALTER TABLE users ADD COLUMN service INTEGER NOT NULL DEFAULT 0 CHECK(service IN (0,1));

-- No event or conversation data. Each account contributes at most four rows per UTC day.
CREATE TABLE daily_usage (
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web','mcp','telegram','shortcuts')),
  did_read INTEGER NOT NULL DEFAULT 0 CHECK (did_read IN (0,1)),
  additions INTEGER NOT NULL DEFAULT 0 CHECK (additions >= 0),
  usd_ticks INTEGER NOT NULL DEFAULT 0 CHECK (usd_ticks >= 0),
  PRIMARY KEY (day, user_id, channel)
) WITHOUT ROWID;
CREATE INDEX daily_usage_user ON daily_usage(user_id);

CREATE TABLE daily_campaigns (
  day TEXT NOT NULL,
  tag TEXT NOT NULL,
  views INTEGER NOT NULL,
  signups INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day,tag)
) WITHOUT ROWID;

-- A short-lived receipt for one tagged page load, independent of any account.
CREATE TABLE campaign_visits (
  digest TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  tag TEXT NOT NULL,
  converted INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);
CREATE INDEX campaign_visits_expiry ON campaign_visits(expires_at);

CREATE TRIGGER campaign_view AFTER INSERT ON campaign_visits BEGIN
  INSERT INTO daily_campaigns(day,tag,views) VALUES(NEW.day,NEW.tag,1)
  ON CONFLICT(day,tag) DO UPDATE SET views=views+1;
END;

ALTER TABLE mail_jobs ADD COLUMN visit_digest TEXT;
ALTER TABLE email_challenges ADD COLUMN visit_digest TEXT;
