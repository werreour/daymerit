-- Queue messages contain only the update ID and deployment generation.
-- Keep arrival order independently of delivery order and processing leases.
CREATE TABLE scoring_work (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  update_id INTEGER NOT NULL UNIQUE,
  generation TEXT NOT NULL,
  user_id TEXT,
  sender_id TEXT,
  payload TEXT,
  wake_after INTEGER NOT NULL,
  recoveries INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX scoring_pending ON scoring_work(user_id,sequence) WHERE completed_at IS NULL;
CREATE INDEX scoring_expiry ON scoring_work(completed_at,created_at);
CREATE INDEX scoring_recovery ON scoring_work(generation,wake_after) WHERE completed_at IS NULL AND recoveries<3;
CREATE INDEX scoring_sender ON scoring_work(sender_id);
CREATE TRIGGER cancel_unlinked_scoring AFTER DELETE ON linked_accounts WHEN OLD.provider='telegram' BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id;
END;
CREATE TRIGGER cancel_moved_scoring AFTER UPDATE OF user_id ON linked_accounts WHEN OLD.provider='telegram' AND NEW.user_id<>OLD.user_id BEGIN
  UPDATE scoring_work SET completed_at=unixepoch(),payload=NULL,user_id=NULL,sender_id=NULL
    WHERE sender_id=OLD.provider_id AND user_id=OLD.user_id;
END;

ALTER TABLE bot_turns ADD COLUMN completed_at INTEGER;
UPDATE bot_turns SET completed_at=unixepoch() WHERE delivered=1;
UPDATE bot_turns SET completed_at=unixepoch() WHERE completed_at IS NULL
  AND id IN (SELECT 'telegram-'||update_id FROM telegram_deliveries WHERE status='failed');
CREATE INDEX bot_turns_expiry ON bot_turns(completed_at);
CREATE INDEX bot_turns_account_expiry ON bot_turns(user_id,completed_at);
CREATE INDEX bot_turns_thread_expiry ON bot_turns(thread_id,user_id);
CREATE INDEX bot_threads_expiry ON bot_threads(updated_at);
CREATE TRIGGER delivered_turn_expiry AFTER UPDATE OF delivered ON bot_turns
WHEN NEW.delivered=1 AND OLD.completed_at IS NULL BEGIN
  UPDATE bot_turns SET completed_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER failed_turn_expiry AFTER UPDATE OF status ON telegram_deliveries
WHEN NEW.status='failed' BEGIN
  UPDATE bot_turns SET completed_at=unixepoch() WHERE id='telegram-'||NEW.update_id AND completed_at IS NULL;
END;
ALTER TABLE bot_operations ADD COLUMN turn_id TEXT;
CREATE INDEX bot_operations_turn ON bot_operations(turn_id);
CREATE INDEX legacy_operation_expiry ON bot_operations(created_at) WHERE turn_id IS NULL;
-- Only a digest of a caller-supplied Shortcuts idempotency key survives pruning.
-- Without this marker a replay after cleanup would create a brand new write.
CREATE TABLE expired_shortcut_keys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX expired_shortcut_owner ON expired_shortcut_keys(user_id);
CREATE TRIGGER expire_turn_receipts AFTER DELETE ON bot_turns BEGIN
  DELETE FROM bot_operations WHERE turn_id=OLD.id;
  INSERT OR IGNORE INTO expired_shortcut_keys(id,user_id)
    SELECT OLD.id,OLD.user_id WHERE length(OLD.id)=41 AND OLD.id LIKE 'shortcut-%'
      AND OLD.completed_at IS NOT NULL AND EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id);
END;
CREATE TRIGGER remove_expired_keys BEFORE DELETE ON users BEGIN
  DELETE FROM expired_shortcut_keys WHERE user_id=OLD.id;
END;

-- Abandoned, expired or unlinked jobs must not leave an unfinished transcript
-- behind. Successful jobs have already settled their processing lease.
CREATE TRIGGER abandoned_scoring AFTER UPDATE OF completed_at ON scoring_work
WHEN NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL BEGIN
  UPDATE telegram_deliveries SET status='failed',lease_until=0,updated_at=NEW.completed_at
    WHERE update_id=NEW.update_id AND status='processing';
END;
