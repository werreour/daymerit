CREATE INDEX sessions_merge_owner ON browser_sessions((CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.mergeOwner') END));
CREATE INDEX sessions_initiator ON browser_sessions((CASE WHEN json_valid(metadata) THEN json_extract(metadata,'$.session') END));

-- Retire pre-ownership notifications without guessing an account from its current email.
DELETE FROM mail_jobs WHERE user_id IS NULL AND kind IN ('deleted','changed','removed');

DROP TRIGGER invalidate_email_approvals_after_change;
DROP TRIGGER invalidate_email_approvals_after_removal;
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
CREATE TRIGGER require_mail_owner BEFORE INSERT ON mail_jobs
WHEN NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id)
BEGIN
  SELECT RAISE(IGNORE);
END;
