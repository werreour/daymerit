-- Pre-release cutover: every browser signs in again. No legacy identity is inferred.
DROP TABLE browser_sessions;
CREATE TABLE browser_sessions (
  cookie_hash TEXT PRIMARY KEY NOT NULL,
  request_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
  pending_until INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  telegram_user_id TEXT,
  metadata TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE CHECK(length(trim(user_id)) > 0),
  purpose TEXT NOT NULL DEFAULT 'login',
  target_user_id TEXT,
  auth_method TEXT NOT NULL DEFAULT 'telegram',
  CHECK(status <> 'approved' OR (user_id IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE INDEX browser_sessions_expiry ON browser_sessions(expires_at);
CREATE INDEX browser_sessions_pending ON browser_sessions(status,pending_until);
CREATE INDEX browser_sessions_user
  ON browser_sessions(user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX browser_sessions_target_user
  ON browser_sessions(target_user_id)
  WHERE target_user_id IS NOT NULL;
CREATE INDEX browser_sessions_telegram_pending
  ON browser_sessions(telegram_user_id)
  WHERE user_id IS NULL AND telegram_user_id IS NOT NULL;
CREATE TRIGGER protect_telegram_link BEFORE UPDATE OF status ON browser_sessions WHEN NEW.purpose='link' AND NEW.status='approved' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM linked_accounts WHERE provider='telegram' AND provider_id=NEW.telegram_user_id AND user_id!=NEW.user_id) THEN RAISE(ABORT,'Telegram account is already linked') END;
END;
