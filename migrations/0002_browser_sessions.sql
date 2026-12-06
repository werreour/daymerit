CREATE TABLE browser_sessions (
  cookie_hash TEXT PRIMARY KEY NOT NULL,
  request_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
  pending_until INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  telegram_user_id TEXT,
  metadata TEXT NOT NULL
);
CREATE INDEX browser_sessions_expiry ON browser_sessions(expires_at);
