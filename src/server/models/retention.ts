import { timestamp } from '../core/clock.js';
import type { Env } from '../core/types.js';
import { pruneSettledDeliveries } from './telegram-deliveries.js';
import { SCORING_LIFETIME } from './scoring-work.js';

const RETENTION = 14 * 86400;
const BATCH_SIZE = 100;

// A retry can resume an old turn under the account lease. Check it in the
// DELETE itself, after bounding the number of candidate rows to examine.
const noActiveShortcut = `NOT EXISTS (
  SELECT 1 FROM request_limits
  WHERE bot_turns.id GLOB 'shortcut-*'
    AND key='shortcut-inflight:' || bot_turns.user_id AND reset_at>?
)`;

// Each turn has a bounded number of tool receipts. Triggers remove its
// receipts in the same transaction, after all supported replay windows.
export async function pruneBotHistory(env: Env, now = timestamp()) {
  const db = env.DB;
  const cutoff = now - RETENTION;
  const statements = [
    db
      .prepare(
        `UPDATE scoring_work SET completed_at=?,payload=NULL,user_id=NULL,sender_id=NULL WHERE sequence IN
 (SELECT sequence FROM scoring_work w WHERE completed_at IS NULL AND created_at<=?
 AND NOT EXISTS (SELECT 1 FROM telegram_deliveries d WHERE d.update_id=w.update_id
   AND d.status='processing' AND d.lease_until>?)
 ORDER BY created_at LIMIT ?)`,
      )
      .bind(now, now - SCORING_LIFETIME, now, BATCH_SIZE),
    db
      .prepare(
        `DELETE FROM scoring_work WHERE sequence IN
 (SELECT sequence FROM scoring_work WHERE completed_at<=? ORDER BY completed_at LIMIT ?)`,
      )
      .bind(cutoff, BATCH_SIZE),
    db
      .prepare(
        `DELETE FROM bot_turns WHERE id IN
 (SELECT id FROM bot_turns WHERE completed_at<=? ORDER BY completed_at LIMIT ?)
 AND ${noActiveShortcut}`,
      )
      .bind(cutoff, BATCH_SIZE, now),
    db
      .prepare(
        `DELETE FROM bot_turns WHERE id IN
 (SELECT id FROM bot_turns INDEXED BY bot_turns_abandoned_shortcuts
 WHERE completed_at IS NULL AND id GLOB 'shortcut-*'
 AND created_at<=datetime(?,'unixepoch') ORDER BY created_at LIMIT ?)
 AND ${noActiveShortcut}`,
      )
      .bind(cutoff, BATCH_SIZE, now),
    db
      .prepare(
        `DELETE FROM bot_threads WHERE id IN (SELECT t.id FROM bot_threads t
 WHERE updated_at<=datetime(?,'unixepoch') AND NOT EXISTS
 (SELECT 1 FROM bot_turns b WHERE b.thread_id=t.id AND b.user_id=t.user_id)
 ORDER BY updated_at LIMIT ?)`,
      )
      .bind(cutoff, BATCH_SIZE),
    // Legacy receipts predate turn_id. Keep them while their account has any
    // unfinished turns. New receipts are removed strictly by turn.
    db
      .prepare(
        `DELETE FROM bot_operations WHERE id IN (SELECT id FROM bot_operations
 WHERE turn_id IS NULL AND created_at<=datetime(?,'unixepoch') AND NOT EXISTS
 (SELECT 1 FROM bot_turns WHERE user_id=json_extract(bot_operations.arguments,'$.userId') AND completed_at IS NULL)
 ORDER BY created_at LIMIT ?)`,
      )
      .bind(cutoff, BATCH_SIZE),
  ];
  for (let pass = 0; pass < 8; pass++) {
    const results = await db.batch(statements);
    if (results.every((result) => result.meta.changes < BATCH_SIZE)) {
      break;
    }
    if (pass === 7) {
      console.warn('Bot history cleanup reached daily work limit');
    }
  }
  await pruneSettledDeliveries(db, now);
}
