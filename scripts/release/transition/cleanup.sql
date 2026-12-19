-- Adopted-away accounts can leave obsolete proofs and reset jobs in 0034.
-- Preserve the surviving owner's login. Its old link target was only a
-- request precondition and must not become the owner of the signed-in session.
DELETE FROM oauth_codes WHERE
  NOT EXISTS (SELECT 1 FROM users WHERE id=oauth_codes.user_id);
-- Old locks encode the deleted account in the key. Keep other quota keys.
DELETE FROM request_limits WHERE key GLOB 'shortcut-inflight:*'
  AND NOT EXISTS (SELECT 1 FROM users WHERE id=substr(request_limits.key,19));
DELETE FROM email_challenges WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM users WHERE id=email_challenges.user_id);
DELETE FROM mail_jobs WHERE user_id IS NOT NULL AND
  NOT EXISTS (SELECT 1 FROM users WHERE id=mail_jobs.user_id);

-- A completed callback in 0034 could still have a future lease. Terminal
-- receipts are already non-replayable. Preserve their digest and expiry.
UPDATE telegram_deliveries SET lease_until=0
 WHERE status IN ('done','failed') AND lease_until<>0;

-- A digest reserved before a crash with no admission, work or turn has no
-- side effect to replay. Verified redelivery allocates its first receipt.
DELETE FROM whatsapp_messages WHERE
  NOT EXISTS (SELECT 1 FROM telegram_deliveries WHERE update_id=-whatsapp_messages.sequence)
  AND NOT EXISTS (SELECT 1 FROM scoring_work WHERE update_id=-whatsapp_messages.sequence)
  AND NOT EXISTS (SELECT 1 FROM bot_turns WHERE id IN
    ('discord-'||whatsapp_messages.sequence,'whatsapp-'||whatsapp_messages.sequence));

-- A cancelled/finished job with no turn and no sender is an empty queue
-- tombstone. Keep its terminal delivery for deduplication, and preserve the
-- AUTOINCREMENT sequence. A pending job must always carry its actual provider.
UPDATE telegram_deliveries SET status='failed',lease_until=0
 WHERE status='processing' AND update_id<0 AND EXISTS (
   SELECT 1 FROM scoring_work w WHERE w.update_id=telegram_deliveries.update_id
    AND w.completed_at IS NOT NULL AND w.user_id IS NULL AND w.sender_id IS NULL AND w.payload IS NULL
 );
DELETE FROM scoring_work WHERE update_id<0 AND completed_at IS NOT NULL
 AND user_id IS NULL AND sender_id IS NULL AND payload IS NULL
 AND NOT EXISTS (SELECT 1 FROM bot_turns WHERE id IN
   ('discord-'||(-scoring_work.update_id),'whatsapp-'||(-scoring_work.update_id)));

-- The original owner handoff (8b83dbd) copied the guide and moved the
-- calendar in the same batch that created legacy_owner. A newer guide
-- supersedes the copy. Never replace the account's current document.
CREATE TABLE check_handoff (ok INTEGER NOT NULL CONSTRAINT incomplete_handoff CHECK(ok=1));
INSERT INTO check_handoff SELECT NOT EXISTS (
  SELECT 1 FROM migration_state m WHERE m.name='legacy_owner' AND (
    EXISTS (SELECT 1 FROM events WHERE user_id='legacy') OR
    EXISTS (SELECT 1 FROM bot_threads WHERE user_id='legacy') OR
    NOT EXISTS (
      SELECT 1 FROM users u JOIN user_rubrics r ON r.user_id=u.id
      JOIN scoring_rubric s ON s.id=1
      WHERE u.id=m.value AND u.id<>'legacy' AND
        (r.version>s.version OR (r.version=s.version AND r.document=s.document))
    )
  )
);
DROP TABLE check_handoff;
UPDATE user_revisions SET version=max(version,(SELECT version FROM event_revision WHERE id=1))
 WHERE user_id=(SELECT value FROM migration_state WHERE name='legacy_owner')
 AND EXISTS (SELECT 1 FROM event_revision WHERE id=1 AND version>1);
DELETE FROM event_revision WHERE id=1 AND version>1 AND EXISTS (
  SELECT 1 FROM migration_state m JOIN users u ON u.id=m.value
  WHERE m.name='legacy_owner' AND u.calendar_revision>=event_revision.version
);
-- Restore the 0004 seed only in the retired singleton. 0043 compares it
-- byte-for-byte against every account's version-one guide.
UPDATE scoring_rubric SET version=1,
 document='{"notes":"Target: 20 points per day. Add or change scoring rules only at the owner request. Ask for the score when no rule applies.","rules":[]}'
 WHERE id=1 AND version>1 AND EXISTS (
  SELECT 1 FROM migration_state WHERE name='legacy_owner'
);
DELETE FROM migration_state WHERE name='legacy_owner';

-- Receipts created before 0024 have no parent key. Only retire unused
-- technical records older than a week. Preserve every turn and reject
-- conversion if an unfinished request can still replay a detached receipt.
DELETE FROM bot_operations WHERE turn_id IS NULL AND unixepoch(created_at)<=unixepoch('now','-7 days')
 AND json_type(arguments,'$.userId')='text'
 AND NOT EXISTS (SELECT 1 FROM bot_turns
   WHERE user_id=json_extract(bot_operations.arguments,'$.userId') AND completed_at IS NULL);

CREATE TABLE check_conversion (
  receipts INTEGER CONSTRAINT missing_receipt_parent CHECK(receipts=1),
  initial_state INTEGER CONSTRAINT unresolved_initial_state CHECK(initial_state=1),
  owner INTEGER CONSTRAINT reporting_owner_missing CHECK(owner=1)
);
INSERT INTO check_conversion SELECT
  NOT EXISTS (SELECT 1 FROM bot_operations WHERE turn_id IS NULL),
  NOT EXISTS (SELECT 1 FROM migration_state)
    AND NOT EXISTS (SELECT 1 FROM event_revision WHERE version<>1)
    AND NOT EXISTS (SELECT 1 FROM scoring_rubric WHERE version<>1),
  NOT EXISTS (SELECT 1 FROM installation_upgrade WHERE previous_stats_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM users WHERE id=previous_stats_id));
DROP TABLE check_conversion;
