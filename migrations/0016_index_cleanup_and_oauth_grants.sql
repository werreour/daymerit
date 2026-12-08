-- Drop unused secondary indexes and replace oauth_grants_user with an active-first
-- ordered index so Settings connection reads and password recovery skip revoked grants.
-- Settled Telegram delivery retention is indexed separately in migration 0017.

DROP INDEX IF EXISTS oauth_tokens_grant;
DROP INDEX IF EXISTS email_challenges_identity;
DROP INDEX IF EXISTS telegram_deliveries_updated;

CREATE INDEX oauth_grants_user_revoked_created
  ON oauth_grants(user_id, revoked, created_at DESC);
DROP INDEX IF EXISTS oauth_grants_user;
