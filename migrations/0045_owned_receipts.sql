-- Block conversion if a historical receipt has no verified parent. Resolve it
-- before cutover. The byte representation of the old argument envelope matters.
CREATE UNIQUE INDEX bot_turns_owner_id ON bot_turns(user_id,id);
CREATE TABLE owned_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(length(operation)>0),
  arguments TEXT NOT NULL CHECK(json_valid(arguments)
    AND json_extract(arguments,'$.userId') IS user_id
    AND json_extract(arguments,'$.name') IS operation),
  result TEXT NOT NULL CHECK(json_valid(result)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id,turn_id) REFERENCES bot_turns(user_id,id) ON DELETE CASCADE
);
INSERT INTO owned_receipts
  SELECT id,json_extract(arguments,'$.userId'),turn_id,json_extract(arguments,'$.name'),
         arguments,result,created_at FROM bot_operations;

DROP TRIGGER expire_turn_receipts;
DROP TABLE bot_operations;
ALTER TABLE owned_receipts RENAME TO bot_operations;
CREATE INDEX bot_operations_user ON bot_operations(user_id,turn_id);
CREATE TRIGGER expire_turn_receipts AFTER DELETE ON bot_turns BEGIN
  INSERT OR IGNORE INTO expired_shortcut_keys(id,user_id)
    SELECT OLD.id,OLD.user_id WHERE length(OLD.id)=41 AND OLD.id GLOB 'shortcut-*'
      AND EXISTS (SELECT 1 FROM users WHERE id=OLD.user_id);
END;
