-- Existing and new accounts get the introduction on their next Telegram request.
-- Message text remains in bot_turns and follows normal history retention.
CREATE TABLE telegram_introductions (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL,
  answer_id TEXT,
  decision TEXT CHECK(decision IN ('confirm','cancel','replace','expired')),
  CHECK((answer_id IS NULL) = (decision IS NULL))
);
CREATE TRIGGER close_unlinked_introduction AFTER DELETE ON linked_accounts
WHEN OLD.provider='telegram' BEGIN
  UPDATE telegram_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND answer_id IS NULL;
END;
CREATE TRIGGER close_moved_introduction AFTER UPDATE OF user_id ON linked_accounts
WHEN OLD.provider='telegram' AND NEW.user_id<>OLD.user_id BEGIN
  UPDATE telegram_introductions SET answer_id='closed',decision='expired'
    WHERE user_id=OLD.user_id AND answer_id IS NULL;
END;
