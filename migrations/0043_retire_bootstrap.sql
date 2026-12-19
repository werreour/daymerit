-- Guard the original singleton seeds before retiring their storage. An unexpected
-- value needs a deliberate conversion, never an automatic overwrite.
CREATE TABLE bootstrap_check (ok INTEGER NOT NULL CHECK(ok=1));
INSERT INTO bootstrap_check SELECT
  NOT EXISTS(SELECT 1 FROM event_revision WHERE id<>1 OR version<>1)
  AND NOT EXISTS(SELECT 1 FROM scoring_rubric WHERE id<>1 OR version<>1 OR
    document<>'{"notes":"Target: 20 points per day. Add or change scoring rules only at the owner request. Ask for the score when no rule applies.","rules":[]}')
  AND NOT EXISTS(SELECT 1 FROM auth_attempts WHERE reset_at>unixepoch())
  AND NOT EXISTS(SELECT 1 FROM migration_state);

-- Every guide edit increments version. Use byte equality to avoid replacing
-- authored text with different whitespace, keys or rule order.
UPDATE user_rubrics SET document='{"notes":"","rules":[]}'
WHERE version=1 AND document=(SELECT document FROM scoring_rubric WHERE id=1);
INSERT INTO bootstrap_check SELECT NOT EXISTS(
  SELECT 1 FROM user_rubrics WHERE NOT json_valid(document) OR length(CAST(document AS BLOB))>60000
);
DROP TABLE bootstrap_check;
DROP TABLE event_revision;
DROP TABLE scoring_rubric;
DROP TABLE auth_attempts;
DROP TABLE migration_state;
