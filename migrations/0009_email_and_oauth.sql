CREATE TABLE account_emails (user_id TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE linked_accounts (provider TEXT NOT NULL, provider_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(provider,provider_id), UNIQUE(user_id,provider));
INSERT INTO linked_accounts(provider,provider_id,user_id) SELECT 'telegram',id,id FROM users WHERE id!='' AND id NOT GLOB '*[^0-9]*';
ALTER TABLE browser_sessions ADD COLUMN user_id TEXT;
UPDATE browser_sessions SET user_id=telegram_user_id WHERE status='approved';
ALTER TABLE browser_sessions ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login';
ALTER TABLE browser_sessions ADD COLUMN target_user_id TEXT;
CREATE TABLE auth_attempts (key TEXT PRIMARY KEY NOT NULL, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
CREATE INDEX auth_attempts_expiry ON auth_attempts(reset_at);
CREATE TABLE oauth_clients (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE oauth_codes (hash TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, scope TEXT NOT NULL, resource TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE oauth_grants (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, client_id TEXT NOT NULL, scope TEXT NOT NULL, resource TEXT NOT NULL, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX oauth_grants_user ON oauth_grants(user_id);
CREATE TABLE oauth_tokens (hash TEXT PRIMARY KEY NOT NULL, grant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN('access','refresh')), expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE TRIGGER protect_telegram_link BEFORE UPDATE OF status ON browser_sessions WHEN NEW.purpose='link' AND NEW.status='approved' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM linked_accounts WHERE provider='telegram' AND provider_id=NEW.telegram_user_id AND user_id!=NEW.user_id) THEN RAISE(ABORT,'Telegram account is already linked') END;
END;
