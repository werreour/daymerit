-- Expand email_challenges.purpose to allow 'change_email' via safe in-place table rebuild,
-- preserving all existing rows, columns, defaults, and active/expiry indexes, and adding
-- lookup indexes for account deletion, email removal, and bot operation receipt cleanup.

CREATE TABLE email_challenges_new (
  hash TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('register','verify','attach','reset','change_email')),
  email TEXT NOT NULL,
  user_id TEXT,
  language TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  password_salt TEXT
);

INSERT INTO email_challenges_new (
  hash,
  purpose,
  email,
  user_id,
  language,
  expires_at,
  created_at,
  used_at,
  password_salt
)
SELECT
  hash,
  purpose,
  email,
  user_id,
  language,
  expires_at,
  created_at,
  used_at,
  password_salt
FROM email_challenges;

DROP TABLE email_challenges;
ALTER TABLE email_challenges_new RENAME TO email_challenges;

CREATE INDEX email_challenges_expiry ON email_challenges(expires_at);
CREATE INDEX email_challenges_user_active
  ON email_challenges(user_id)
  WHERE user_id IS NOT NULL AND used_at IS NULL;
CREATE INDEX email_challenges_email ON email_challenges(email);
CREATE INDEX email_challenges_user
  ON email_challenges(user_id)
  WHERE user_id IS NOT NULL;
CREATE INDEX oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX bot_operations_user
  ON bot_operations(json_extract(arguments, '$.userId'));
