import { HttpError } from '../../shared/errors.js';
import { timestamp } from './clock.js';
import type { Session } from './types.js';

export const RECENT_AUTH_SECONDS = 900;

export const sessionUserId = (session: Session | null): string | null | undefined =>
  session?.user_id;

export function sessionStatus(session: Session | null): string {
  if (!session) {
    return 'expired';
  }
  if (session.status === 'pending' && session.pending_until <= timestamp()) {
    return 'expired';
  }
  // Telegram has approved this browser, but registration is still pending.
  if (
    session.status === 'pending' &&
    session.purpose === 'login' &&
    (session.auth_method === 'telegram' ||
      session.auth_method === 'whatsapp' ||
      session.auth_method === 'discord') &&
    session.telegram_user_id &&
    session.approved_at !== null
  ) {
    return 'agreement';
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

export function requireRecentAccountSession(
  session: Session | null,
  userId: string,
  message = 'Sign in again before changing linked accounts.',
  method?: 'telegram',
): asserts session is Session {
  if (!session || session.status !== 'approved' || session.user_id !== userId) {
    throw new HttpError(message, 401);
  }
  if (!isRecentSession(session, userId, method)) {
    throw new HttpError(
      message,
      401,
      undefined,
      method ? 'TELEGRAM_AUTH_REQUIRED' : 'RECENT_AUTH_REQUIRED',
    );
  }
}
