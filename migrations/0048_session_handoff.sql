-- Only a completed login gives a browser access. Keep the original request
-- for polling and idempotent callbacks until its own short deadline.
CREATE TABLE signed_in (
  cookie_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE CHECK(length(trim(user_id))>0),
  auth_method TEXT NOT NULL CHECK(auth_method IN ('email','telegram','whatsapp','discord')),
  sender_id TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
INSERT INTO signed_in
 SELECT cookie_hash,user_id,auth_method,telegram_user_id,created_at,approved_at,expires_at
 FROM browser_sessions WHERE purpose='login' AND status='approved';

CREATE TABLE auth_requests (
  request_hash TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied')),
  pending_until INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  sender_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata)),
  user_id TEXT,
  purpose TEXT NOT NULL DEFAULT 'login' CHECK(purpose IN ('login','link','reauth','unlink','bot-detach','bot-remove','bot-erase')),
  target_user_id TEXT,
  provider TEXT NOT NULL CHECK(provider IN ('telegram','whatsapp','discord')),
  cookie_hash TEXT UNIQUE,
  session_hash TEXT,
  merge_owner TEXT,
  choice TEXT CHECK(choice IN ('keepBot','keepWeb','bothFull','separate')),
  proof TEXT,
  claim_id TEXT UNIQUE,
  visit_digest TEXT,
  calendar_conflict INTEGER NOT NULL DEFAULT 0 CHECK(calendar_conflict IN (0,1)),
  CHECK((purpose='login')=(cookie_hash IS NOT NULL)),
  CHECK(status<>'approved' OR (approved_at IS NOT NULL AND user_id IS NOT NULL))
);
INSERT INTO auth_requests
 SELECT request_hash,status,pending_until,min(expires_at,pending_until),created_at,approved_at,telegram_user_id,
   json_remove(metadata,'$.session','$.mergeOwner','$.choice','$.mergeProof','$.visit','$.calendarConflict'),
   user_id,purpose,target_user_id,auth_method,CASE WHEN purpose='login' THEN cookie_hash END,
   json_extract(metadata,'$.session'),json_extract(metadata,'$.mergeOwner'),json_extract(metadata,'$.choice'),
   json_extract(metadata,'$.mergeProof'),NULL,json_extract(metadata,'$.visit'),coalesce(json_extract(metadata,'$.calendarConflict'),0)
 FROM browser_sessions WHERE auth_method<>'email';
CREATE TABLE pending_approvals AS SELECT * FROM identity_approvals;
DROP TRIGGER invalidate_email_approvals_after_change;
DROP TRIGGER invalidate_email_approvals_after_removal;
DROP TABLE identity_approvals;
DROP TABLE browser_sessions;
ALTER TABLE signed_in RENAME TO browser_sessions;
CREATE INDEX browser_sessions_expiry ON browser_sessions(expires_at);
CREATE INDEX browser_sessions_user ON browser_sessions(user_id);
CREATE INDEX auth_requests_expiry ON auth_requests(expires_at);
CREATE INDEX auth_requests_user ON auth_requests(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX auth_requests_target ON auth_requests(target_user_id) WHERE target_user_id IS NOT NULL;
CREATE INDEX auth_requests_sender ON auth_requests(sender_id,created_at DESC,request_hash DESC) WHERE sender_id IS NOT NULL;
CREATE INDEX auth_requests_merge ON auth_requests(merge_owner) WHERE merge_owner IS NOT NULL;
CREATE INDEX auth_requests_session ON auth_requests(session_hash) WHERE session_hash IS NOT NULL;

CREATE TRIGGER login_handoff AFTER UPDATE OF status ON auth_requests
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.purpose='login' BEGIN
  INSERT INTO browser_sessions(cookie_hash,user_id,auth_method,sender_id,created_at,approved_at,expires_at)
  VALUES(NEW.cookie_hash,NEW.user_id,NEW.provider,NEW.sender_id,NEW.created_at,NEW.approved_at,NEW.expires_at);
  UPDATE auth_requests SET expires_at=pending_until WHERE request_hash=NEW.request_hash;
END;
CREATE TRIGGER invalidate_dependent_requests AFTER DELETE ON browser_sessions BEGIN
  DELETE FROM auth_requests WHERE session_hash=OLD.cookie_hash OR cookie_hash=OLD.cookie_hash;
END;
CREATE TRIGGER protect_messenger_link BEFORE UPDATE OF status ON auth_requests
WHEN NEW.purpose='link' AND NEW.status='approved' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM linked_accounts WHERE provider=NEW.provider AND provider_id=NEW.sender_id AND user_id!=NEW.user_id)
 THEN RAISE(ABORT,'Messenger account is already linked') END;
END;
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
INSERT INTO identity_approvals SELECT * FROM pending_approvals;
DROP TABLE pending_approvals;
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
