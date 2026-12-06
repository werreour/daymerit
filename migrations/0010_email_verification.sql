ALTER TABLE account_emails ADD COLUMN verified_at INTEGER;
ALTER TABLE browser_sessions ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'telegram';
CREATE TABLE email_challenges (
 hash TEXT PRIMARY KEY NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('register','verify','attach','reset')),
 email TEXT NOT NULL,
 user_id TEXT,
 language TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 used_at INTEGER
);
CREATE INDEX email_challenges_expiry ON email_challenges(expires_at);
CREATE INDEX email_challenges_identity ON email_challenges(email,purpose,created_at);
CREATE TABLE local_email_preview (
 id TEXT PRIMARY KEY NOT NULL,
 recipient TEXT NOT NULL,
 subject TEXT NOT NULL,
 text TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE request_limits (key TEXT PRIMARY KEY NOT NULL,count INTEGER NOT NULL,reset_at INTEGER NOT NULL);
CREATE INDEX request_limits_expiry ON request_limits(reset_at);
-- Existing password sessions did not record an auth method. Do not grandfather them as Telegram.
UPDATE browser_sessions SET auth_method='email' WHERE purpose='login' AND status='approved' AND telegram_user_id IS NULL AND user_id IN(SELECT user_id FROM account_emails);
