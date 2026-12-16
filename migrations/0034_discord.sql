-- Discord shares the negative delivery sequence with WhatsApp.
CREATE TRIGGER failed_discord_turn AFTER UPDATE OF status ON telegram_deliveries
WHEN NEW.update_id<0 AND NEW.status='failed' BEGIN
  UPDATE bot_turns SET completed_at=unixepoch() WHERE id='discord-'||(-NEW.update_id) AND completed_at IS NULL;
END;
CREATE TABLE discord_introductions (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL,
  answer_id TEXT,
  decision TEXT CHECK(decision IN ('confirm','cancel','replace','expired')),
  CHECK((answer_id IS NULL) = (decision IS NULL))
);
CREATE TRIGGER close_unlinked_discord AFTER DELETE ON linked_accounts
WHEN OLD.provider='discord' BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL;
  UPDATE discord_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND answer_id IS NULL;
END;
CREATE TRIGGER close_moved_discord AFTER UPDATE OF user_id ON linked_accounts
WHEN OLD.provider='discord' AND NEW.user_id<>OLD.user_id BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id AND completed_at IS NULL;
  UPDATE discord_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND answer_id IS NULL;
END;

-- Extend the channel constraint without discarding existing aggregate counters.
CREATE TABLE daily_usage_next (
  day TEXT NOT NULL DEFAULT CURRENT_DATE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web','mcp','telegram','whatsapp','discord','shortcuts')),
  did_read INTEGER NOT NULL DEFAULT 0 CHECK (did_read IN (0,1)),
  additions INTEGER NOT NULL DEFAULT 0 CHECK (additions >= 0),
  usd_ticks INTEGER NOT NULL DEFAULT 0 CHECK (usd_ticks >= 0),
  PRIMARY KEY (day, user_id, channel)
) WITHOUT ROWID;
INSERT INTO daily_usage_next(day,user_id,channel,did_read,additions,usd_ticks)
  SELECT day,user_id,channel,did_read,additions,usd_ticks FROM daily_usage;
DROP TABLE daily_usage;
ALTER TABLE daily_usage_next RENAME TO daily_usage;
CREATE INDEX daily_usage_user ON daily_usage(user_id);
