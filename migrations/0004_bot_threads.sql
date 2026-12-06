ALTER TABLE bot_turns ADD COLUMN thread_id TEXT;
ALTER TABLE bot_turns ADD COLUMN routing TEXT;
CREATE TABLE bot_threads (
 id TEXT PRIMARY KEY NOT NULL,
 chat_id TEXT NOT NULL,
 language TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '',
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX bot_threads_chat ON bot_threads(chat_id,updated_at DESC);
UPDATE scoring_rubric SET document='{"notes":"Target: 20 points per day. Add or change scoring rules only at the owner request. Ask for the score when no rule applies.","rules":[]}' WHERE version=1;
