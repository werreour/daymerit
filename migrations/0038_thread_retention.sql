ALTER TABLE bot_threads ADD COLUMN is_empty INTEGER NOT NULL DEFAULT 1 CHECK(is_empty IN (0,1));

-- A stale or foreign pointer cannot keep a transcript or summary alive.
UPDATE bot_turns SET thread_id=NULL, routing=NULL
  WHERE thread_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM bot_threads t
      WHERE t.id=bot_turns.thread_id AND t.user_id=bot_turns.user_id AND t.chat_id=bot_turns.chat_id
  );
UPDATE bot_threads SET is_empty=0 WHERE EXISTS (
  SELECT 1 FROM bot_turns b WHERE b.thread_id=bot_threads.id AND b.user_id=bot_threads.user_id
);
CREATE INDEX empty_threads ON bot_threads(updated_at,id) WHERE is_empty=1;
CREATE INDEX unlinked_age ON bot_turns(thread_id,coalesce(completed_at,unixepoch(created_at)),id)
  WHERE thread_id IS NULL;

CREATE TRIGGER mark_thread_insert AFTER INSERT ON bot_turns WHEN NEW.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
END;
CREATE TRIGGER mark_thread_change AFTER UPDATE OF thread_id ON bot_turns WHEN OLD.thread_id IS NOT NEW.thread_id BEGIN
  UPDATE bot_threads SET is_empty=0 WHERE id=NEW.thread_id AND user_id=NEW.user_id AND is_empty=1;
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;
CREATE TRIGGER mark_thread_delete AFTER DELETE ON bot_turns WHEN OLD.thread_id IS NOT NULL BEGIN
  UPDATE bot_threads SET is_empty=1 WHERE id=OLD.thread_id AND user_id=OLD.user_id
    AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE thread_id=OLD.thread_id AND user_id=OLD.user_id);
END;
CREATE TRIGGER clear_orphaned_threads BEFORE DELETE ON bot_threads BEGIN
  UPDATE bot_turns SET thread_id=NULL,routing=NULL WHERE thread_id=OLD.id AND user_id=OLD.user_id;
END;
