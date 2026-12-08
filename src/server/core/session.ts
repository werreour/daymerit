import { timestamp } from './clock.js';
import type { Session } from './types.js';

export const RECENT_AUTH_SECONDS = 900;

export const sessionUserId = (session: Session | null): string | null | undefined =>
  session?.user_id || session?.telegram_user_id;

export function sessionStatus(session: Session | null): string {
  if (!session) {
    return 'expired';
  }
  if (session.status === 'pending' && session.pending_until <= timestamp()) {
    return 'expired';
  }
  return session.status;
}

export function isRecentSession(
  session: Session | null,
  userId: string | null | undefined,
  method?: string,
): boolean {
  if (!session || !userId) {
    return false;
  }
  if (sessionStatus(session) !== 'approved' || sessionUserId(session) !== userId) {
    return false;
  }
  if (method && session.auth_method !== method) {
    return false;
  }
  return (session.approved_at ?? 0) >= timestamp() - RECENT_AUTH_SECONDS;
}
