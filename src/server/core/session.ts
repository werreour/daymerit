import { HttpError } from '../../shared/errors.js';
import type { Session, AuthRequest } from './types.js';

export const RECENT_AUTH_MS = 900_000;

export const sessionUserId = (session: Session | AuthRequest | null): string | null | undefined =>
  session?.user_id;

export function sessionStatus(session: Session | AuthRequest | null): string {
  if (!session) {
    return 'expired';
  }
  if (!('status' in session)) {
    return 'approved';
  }
  if (session.status === 'pending' && session.pending_until <= Date.now()) {
    return 'expired';
  }
  // Telegram has approved this browser, but registration is still pending.
  if (
    session.status === 'pending' &&
    session.purpose === 'login' &&
    session.sender_id &&
    session.approved_at !== null
  ) {
    return 'agreement';
  }
  return session.status;
}

export function requireRecentAccountSession(
  session: Session | AuthRequest | null,
  userId: string,
  message = 'Sign in again before changing linked accounts.',
): asserts session is Session {
  if (!session || 'status' in session || session.user_id !== userId) {
    throw new HttpError(message, 401, undefined, 'SIGN_IN_REQUIRED');
  }
  if (session.approved_at < Date.now() - RECENT_AUTH_MS) {
    throw new HttpError(message, 401, undefined, 'RECENT_AUTH_REQUIRED');
  }
}
