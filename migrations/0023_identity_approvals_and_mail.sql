-- No plaintext codes or bearer links. The outbox survives deletion only for final notifications.
CREATE TABLE identity_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cookie_hash TEXT NOT NULL REFERENCES browser_sessions(cookie_hash) ON DELETE CASCADE,
  email TEXT NOT NULL,
  target TEXT,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX identity_approval_owner ON identity_approvals(user_id);
CREATE INDEX identity_approval_cookie ON identity_approvals(cookie_hash);
CREATE INDEX identity_approval_expiry ON identity_approvals(expires_at);
CREATE TABLE mail_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('register','reset','attach','change_email','approve_change','approve_removal','changed','removed','deleted')),
  email TEXT NOT NULL,
  language TEXT NOT NULL,
  user_id TEXT,
  source_email TEXT,
  generation TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  dispatched INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX mail_jobs_owner ON mail_jobs(user_id);
CREATE INDEX mail_jobs_email ON mail_jobs(email);
CREATE INDEX mail_jobs_expiry ON mail_jobs(expires_at);
CREATE INDEX mail_jobs_recovery ON mail_jobs(dispatched, lease_until);
-- Existing 'change_email' links predate dual confirmation and cannot be accepted.
DELETE FROM email_challenges WHERE purpose='change_email';
ALTER TABLE email_challenges ADD COLUMN source_email TEXT;
CREATE TRIGGER invalidate_email_approvals_after_change AFTER UPDATE OF email,user_id ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE email = OLD.email AND kind IN ('register','reset');
END;
CREATE TRIGGER invalidate_email_approvals_after_removal AFTER DELETE ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE email = OLD.email AND kind IN ('register','reset');
END;
