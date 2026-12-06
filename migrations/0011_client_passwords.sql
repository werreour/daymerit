-- Existing verifiers remain intact until the owner completes an email recovery.
ALTER TABLE account_emails ADD COLUMN password_scheme TEXT NOT NULL DEFAULT 'legacy-scrypt';
ALTER TABLE email_challenges ADD COLUMN password_salt TEXT;
