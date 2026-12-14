-- Existing accounts retain access. No historical acceptance time is inferred.
ALTER TABLE users ADD COLUMN terms_accepted INTEGER NOT NULL DEFAULT 0 CHECK(terms_accepted IN (0,1));
UPDATE users SET terms_accepted=1;
