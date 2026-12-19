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
