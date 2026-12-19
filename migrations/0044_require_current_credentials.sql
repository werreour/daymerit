-- Deploy checks the one-time exclusion first. The constraint aborts this
-- migration if any other legacy credential remains, even after preflight.
CREATE TABLE current_credentials (
  user_id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  verified_at INTEGER,
  password_scheme TEXT NOT NULL CHECK(password_scheme='pbkdf2-hmac-v1')
);
INSERT INTO current_credentials
  SELECT user_id,email,password_hash,salt,created_at,verified_at,password_scheme FROM account_emails;
DROP TABLE account_emails;
ALTER TABLE current_credentials RENAME TO account_emails;

CREATE TRIGGER invalidate_email_approvals_after_change AFTER UPDATE OF email,user_id ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id AND kind NOT IN ('changed','removed');
  DELETE FROM mail_jobs WHERE user_id IS NULL AND email = OLD.email AND kind IN ('register','reset');
END;
CREATE TRIGGER invalidate_email_approvals_after_removal AFTER DELETE ON account_emails BEGIN
  DELETE FROM identity_approvals WHERE user_id = OLD.user_id;
  DELETE FROM mail_jobs WHERE user_id = OLD.user_id AND kind NOT IN ('changed','removed');
  DELETE FROM mail_jobs WHERE user_id IS NULL AND email = OLD.email AND kind IN ('register','reset');
END;
