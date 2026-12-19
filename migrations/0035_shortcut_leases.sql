CREATE TABLE shortcut_leases (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  deadline INTEGER NOT NULL CHECK(typeof(deadline)='integer' AND deadline BETWEEN -8640000000000000 AND 8640000000000000)
);
CREATE INDEX shortcut_lease_expiry ON shortcut_leases(deadline);

-- During rollout a previous Worker can still acquire the old lock via UPSERT.
CREATE TRIGGER respect_shortcut_leases BEFORE INSERT ON request_limits
WHEN NEW.key GLOB 'shortcut-inflight:*' AND (
  NOT EXISTS (SELECT 1 FROM users WHERE id=substr(NEW.key,19)) OR
  EXISTS (SELECT 1 FROM shortcut_leases WHERE user_id=substr(NEW.key,19)
    AND deadline>unixepoch('subsec')*1000)
)
BEGIN
  SELECT RAISE(IGNORE);
END;
