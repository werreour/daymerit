import { sql } from 'drizzle-orm';
import { botTurns } from './orm/schema.js';

export const UNUSED_LIFETIME = 7 * 86_400_000;
export const HISTORY_LIFETIME = 14 * 86_400_000;

// Scheduled deletion can lag. Reads and updates must respect the same cutoff.
export function liveTurn(now = Date.now()) {
  return sql`CASE WHEN ${botTurns.thread_id} IS NULL
 THEN coalesce(${botTurns.completed_at},${botTurns.created_at})>${now - UNUSED_LIFETIME}
 ELSE ${botTurns.completed_at} IS NULL OR ${botTurns.completed_at}>${now - HISTORY_LIFETIME} END`;
}
