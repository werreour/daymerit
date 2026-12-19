-- Persist the allocation separately from the copy. A retry of the copy must
-- reuse these IDs. Never return the mapping to the release runner.
CREATE TABLE account_rekey (
  previous_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL UNIQUE CHECK(
    length(account_id)=41 AND substr(account_id,1,5)='acct_' AND
    substr(account_id,14,1)='-' AND substr(account_id,19,1)='-' AND
    substr(account_id,24,1)='-' AND substr(account_id,29,1)='-' AND
    length(replace(substr(account_id,6),'-',''))=32 AND
    replace(substr(account_id,6),'-','') NOT GLOB '*[^a-fA-F0-9]*'
  )
);

-- A single allocator handles the backfill and any registration between
-- migrations. INSERT, never REPLACE, so a collision aborts the transaction.
CREATE TRIGGER allocate_account_id AFTER INSERT ON users BEGIN
  INSERT INTO account_rekey(previous_id,account_id)
  VALUES(NEW.id, CASE WHEN length(NEW.id)=41 AND NEW.id GLOB 'acct_????????-????-????-????-????????????'
    AND length(replace(substr(NEW.id,6),'-',''))=32
    AND replace(substr(NEW.id,6),'-','') NOT GLOB '*[^a-fA-F0-9]*'
    THEN NEW.id ELSE 'acct_'||lower(hex(randomblob(4))||'-'||hex(randomblob(2))||
      '-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',1+(random() & 3),1)||
      substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))) END);
END;
CREATE TRIGGER forget_account_id AFTER DELETE ON users BEGIN
  DELETE FROM account_rekey WHERE previous_id=OLD.id;
END;

INSERT INTO account_rekey(previous_id,account_id)
SELECT id, CASE WHEN length(id)=41 AND id GLOB 'acct_????????-????-????-????-????????????'
    AND length(replace(substr(id,6),'-',''))=32
    AND replace(substr(id,6),'-','') NOT GLOB '*[^a-fA-F0-9]*'
    THEN id ELSE 'acct_'||lower(hex(randomblob(4))||'-'||hex(randomblob(2))||
      '-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',1+(random() & 3),1)||
      substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))) END
FROM users;

-- A numeric reporting owner may be assigned a preselected new UUID using
-- private release inputs. Never export the mapping to configure the Worker.
UPDATE account_rekey SET account_id=(SELECT next_stats_id FROM installation_upgrade)
 WHERE previous_id=(SELECT previous_stats_id FROM installation_upgrade);
CREATE TABLE reporting_check (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO reporting_check SELECT NOT EXISTS (
  SELECT 1 FROM installation_upgrade WHERE previous_stats_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM account_rekey WHERE previous_id=previous_stats_id AND account_id=next_stats_id
  )
);
DROP TABLE reporting_check;
DROP TABLE installation_upgrade;
