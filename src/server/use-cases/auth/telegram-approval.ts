import { fail } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import type { Env, Session } from '../../core/types.js';
import { sessionStatus } from '../../core/session.js';
import {
  claimPendingSessionForTelegram,
  findSessionByRequestHash,
  recordLoginDecision,
  PENDING_SECONDS,
  SESSION_SECONDS,
} from '../../models/sessions.js';
import { telegramAccount } from '../../models/users.js';
import { approveTelegramLink } from './link-telegram.js';

interface ChallengeSession {
  requestHash: string;
  session: Session;
}

export interface TelegramAuthInspectResult {
  purpose: string;
  status: string;
  createdAt: number;
  metadata: Record<string, string>;
}

export interface TelegramAuthDecisionResult {
  status: 'approved' | 'denied';
  purpose?: 'login' | 'link';
  uiLanguage?: string;
}

async function loadChallengeSession(
  env: Env,
  challenge: string,
  userId: string,
): Promise<ChallengeSession> {
  if (!/^[\w-]{43}$/.test(challenge)) {
    fail('Route not found.', 404);
  }
  if (!/^[1-9]\d{0,19}$/.test(userId)) {
    fail('Invalid Telegram identity.', 403);
  }
  const requestHash = await hash(challenge);
  const session = await findSessionByRequestHash(env, requestHash);
  const now = timestamp();
  if (!session || session.expires_at <= now || session.pending_until <= now) {
    fail('This sign-in request has expired. Create a new request on the website.', 410);
  }
  return { requestHash, session };
}

export async function inspectTelegramAuth(
  env: Env,
  challenge: string,
  userId: string,
): Promise<TelegramAuthInspectResult> {
  const { requestHash } = await loadChallengeSession(env, challenge, userId);
  await claimPendingSessionForTelegram(env, requestHash, userId);
  const session = await findSessionByRequestHash(env, requestHash);
  if (!session || session.telegram_user_id !== userId) {
    fail('This request belongs to a different Telegram account.', 409);
  }
  return {
    purpose: session.purpose,
    status: sessionStatus(session),
    createdAt: session.created_at * 1000,
    metadata: JSON.parse(session.metadata) as Record<string, string>,
  };
}

async function completeLinkApproval(
  env: Env,
  session: Session,
  requestHash: string,
  userId: string,
): Promise<TelegramAuthDecisionResult> {
  await approveTelegramLink(env, session, userId);
  const linked = await findSessionByRequestHash(env, requestHash);
  if (!linked || linked.status !== 'approved') {
    fail('The account changed. Start linking again.', 409);
  }
  return { status: 'approved', purpose: 'link' };
}

async function completeLoginDecision(
  env: Env,
  session: Session,
  requestHash: string,
  userId: string,
  status: 'approved' | 'denied',
): Promise<TelegramAuthDecisionResult> {
  if (session.status !== 'pending') {
    if (session.status === status) {
      return { status };
    }
    fail('The decision is already final or this request is unavailable.', 409);
  }
  const metadata = JSON.parse(session.metadata) as { uiLanguage?: string };
  const user =
    status === 'approved' ? await telegramAccount(env, userId, metadata.uiLanguage) : null;
  const now = timestamp();
  await recordLoginDecision(env, {
    requestHash,
    telegramUserId: userId,
    status,
    approvedAt: status === 'approved' ? now : null,
    expiresAt:
      status === 'approved'
        ? now + SESSION_SECONDS
        : Math.min(session.expires_at, now + PENDING_SECONDS),
    userId: user?.id ?? null,
    now,
  });
  const updated = await findSessionByRequestHash(env, requestHash);
  if (!updated || updated.telegram_user_id !== userId || updated.status !== status) {
    fail('The decision is already final or this request is unavailable.', 409);
  }
  return { status };
}

export async function decideTelegramAuth(
  env: Env,
  challenge: string,
  userId: string,
  decision: unknown,
): Promise<TelegramAuthDecisionResult> {
  const { requestHash, session } = await loadChallengeSession(env, challenge, userId);
  if (session.telegram_user_id !== userId) {
    fail('This request belongs to a different Telegram account.', 409);
  }
  if (decision !== 'approve' && decision !== 'deny') {
    fail('Invalid decision.');
  }
  const status = decision === 'approve' ? 'approved' : 'denied';
  const result =
    session.purpose === 'link' && status === 'approved'
      ? await completeLinkApproval(env, session, requestHash, userId)
      : await completeLoginDecision(env, session, requestHash, userId, status);
  const metadata = JSON.parse(session.metadata) as Record<string, unknown>;
  return {
    ...result,
    purpose: session.purpose === 'link' ? 'link' : 'login',
    ...(typeof metadata.uiLanguage === 'string' ? { uiLanguage: metadata.uiLanguage } : {}),
  };
}
