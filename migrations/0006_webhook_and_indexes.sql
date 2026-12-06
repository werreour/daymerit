CREATE TABLE telegram_deliveries (
  update_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'processing' CHECK(status IN ('processing','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  lease_until INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX telegram_deliveries_updated ON telegram_deliveries(updated_at);
CREATE INDEX bot_turns_thread ON bot_turns(thread_id);
CREATE INDEX bot_turns_chat_order ON bot_turns(chat_id);
CREATE INDEX bot_threads_chat_order ON bot_threads(chat_id, updated_at DESC);
CREATE INDEX browser_sessions_pending ON browser_sessions(status,pending_until);
