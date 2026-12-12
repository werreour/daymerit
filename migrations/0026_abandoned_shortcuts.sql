-- Failed Shortcuts calls have no delivery receipt to mark their turns complete.
CREATE INDEX bot_turns_abandoned_shortcuts ON bot_turns(created_at)
  WHERE completed_at IS NULL AND id GLOB 'shortcut-*';

-- A write may have committed even if the caller never received a reply.
-- Retire keyed turns on deletion regardless of delivery status.
DROP TRIGGER expire_turn_receipts;
CREATE TRIGGER expire_turn_receipts AFTER DELETE ON bot_turns BEGIN
  DELETE FROM bot_operations WHERE turn_id=OLD.id;
  INSERT OR IGNORE INTO expired_shortcut_keys(id,user_id)
    SELECT OLD.id,OLD.user_id WHERE length(OLD.id)=41 AND OLD.id GLOB 'shortcut-*'
      AND EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id);
END;
