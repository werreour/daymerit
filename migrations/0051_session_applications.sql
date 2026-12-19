-- Existing cookies and in-flight requests were all issued by the calendar app.
-- Cookie/request hashes are already globally unique. An application index would
-- not narrow any lookup further.
ALTER TABLE browser_sessions ADD COLUMN application TEXT NOT NULL DEFAULT 'app'
  CHECK(application='app' OR (application='stats' AND auth_method IN ('email','telegram')));
ALTER TABLE auth_requests ADD COLUMN application TEXT NOT NULL DEFAULT 'app'
  CHECK(application='app' OR (
    application='stats' AND purpose='login' AND provider='telegram'
    AND target_user_id IS NOT NULL AND session_hash IS NULL
    AND (status<>'approved' OR user_id=target_user_id)
  ));

DROP TRIGGER login_handoff;
CREATE TRIGGER login_handoff AFTER UPDATE OF status ON auth_requests
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.purpose='login' BEGIN
  INSERT INTO browser_sessions(cookie_hash,user_id,auth_method,sender_id,created_at,approved_at,expires_at,application)
  VALUES(NEW.cookie_hash,NEW.user_id,NEW.provider,NEW.sender_id,NEW.created_at,NEW.approved_at,NEW.expires_at,NEW.application);
  UPDATE auth_requests SET expires_at=pending_until WHERE request_hash=NEW.request_hash;
END;
