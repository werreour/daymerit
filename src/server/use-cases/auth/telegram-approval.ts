import { messengerFor, whatsappConfig, discordConfig } from '../../core/messenger.js';
import { recordProofDecision } from '../../models/identity-approvals.js';
import { allowPreviewTelegram } from '../../core/preview.js';
import { z } from 'zod';
import { fail } from '../../../shared/errors.js';
import { hash } from '../../core/crypto.js';
import type { Env, AuthRequest } from '../../core/types.js';
import { sessionStatus } from '../../core/session.js';
import { isHandoff, SESSION_SECONDS } from '../../models/sessions.js';
import {
  claimPendingSessionForTelegram,
  findSessionByRequestHash,
  recordLoginDecision,
} from '../../models/auth-requests.js';
import { acceptMessengerRegistration, messengerRegistration } from '../../models/users.js';
import { inspectLinkChoice, approveTelegramLink } from './link-telegram.js';

interface ChallengeSession {
  requestHash: string;
  session: AuthRequest;
}

export interface TelegramAuthInspectResult {
  choice?: import('../../models/bot-links.js').LinkChoice | undefined;
  purpose: string;
  status: string;
  createdAt: number;
  metadata: Record<string, string>;
}

export interface TelegramAuthDecisionResult {
  status: 'approved' | 'denied';
  purpose?: 'login' | 'link' | 'reauth' | 'unlink';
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
  const valid =
    messengerFor(userId) === 'discord'
      ? discordConfig(env) && /^dc:[a-f0-9]{64}$/.test(userId)
      : messengerFor(userId) === 'whatsapp'
        ? whatsappConfig(env) && /^wa:[a-f0-9]{64}$/.test(userId)
        : allowPreviewTelegram(env, userId) && /^[1-9]\d{0,19}$/.test(userId);
  if (!valid) {
    fail('Invalid Telegram identity.', 403);
  }
  const requestHash = await hash(challenge);
  const session = await findSessionByRequestHash(env, requestHash);
  const now = Date.now();
  if (
    !session ||
    session.purpose.startsWith('bot-') ||
    session.provider !== messengerFor(userId) ||
    session.expires_at <= now ||
    session.pending_until <= now
  ) {
    fail('This sign-in request has expired. Create a new request on the website.', 410);
  }
  if (session.application === 'stats') {
    const owner = await messengerRegistration(env, userId);
    if (!owner?.accepted || owner.id !== session.target_user_id) {
      fail('Route not found.', 404);
    }
  }
  return { requestHash, session };
}

function readMetadata(session: AuthRequest) {
  try {
    return z.record(z.string(), z.string()).parse(JSON.parse(session.metadata));
  } catch {
    fail('The decision is already final or this request is unavailable.', 409);
  }
}

export async function inspectTelegramAuth(
  env: Env,
  challenge: string,
  userId: string,
): Promise<TelegramAuthInspectResult> {
  const { requestHash } = await loadChallengeSession(env, challenge, userId);
  await claimPendingSessionForTelegram(env, requestHash, userId);
  const session = await findSessionByRequestHash(env, requestHash);
  if (!session || session.sender_id !== userId) {
    fail('This request belongs to a different Telegram account.', 409);
  }
  const metadata = readMetadata(session);
  const choice =
    session.purpose === 'link' && session.status === 'pending'
      ? await inspectLinkChoice(env, session, userId)
      : undefined;
  return {
    ...(choice ? { choice } : {}),
    purpose: session.purpose,
    status: sessionStatus(session) === 'agreement' ? 'approved' : sessionStatus(session),
    createdAt: session.created_at,
    metadata,
  };
}

async function completeLinkApproval(
  env: Env,
  session: AuthRequest,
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
  session: AuthRequest,
  requestHash: string,
  userId: string,
  status: 'approved' | 'denied',
): Promise<TelegramAuthDecisionResult> {
  if (sessionStatus(session) === 'agreement') {
    if (status === 'approved') {
      return { status };
    }
    fail('The decision is already final or this request is unavailable.', 409);
  }
  if (session.status !== 'pending') {
    if (session.status === status) {
      return { status };
    }
    fail('The decision is already final or this request is unavailable.', 409);
  }
  const user = status === 'approved' ? await messengerRegistration(env, userId) : null;
  const nextStatus = status === 'approved' && !user?.accepted ? 'pending' : status;
  const now = Date.now();
  await recordLoginDecision(env, {
    requestHash,
    telegramUserId: userId,
    status: nextStatus,
    approvedAt: status === 'approved' ? now : null,
    // Only older browsers keep their original cookie after approval.
    expiresAt:
      !isHandoff(session.cookie_hash) && status === 'approved'
        ? now + SESSION_SECONDS * 1000
        : session.pending_until,
    userId: user?.id ?? null,
    now,
  });
  const updated = await findSessionByRequestHash(env, requestHash);
  if (
    !updated ||
    updated.sender_id !== userId ||
    updated.status !== nextStatus ||
    (nextStatus === 'pending' && sessionStatus(updated) !== 'agreement')
  ) {
    fail('The decision is already final or this request is unavailable.', 409);
  }
  return { status };
}

export async function finishTelegramLogin(env: Env, session: AuthRequest | null) {
  if (
    !session?.sender_id ||
    sessionStatus(session) !== 'agreement' ||
    (session.provider === 'discord'
      ? !discordConfig(env)
      : session.provider === 'whatsapp'
        ? !whatsappConfig(env)
        : !allowPreviewTelegram(env, session.sender_id))
  ) {
    fail('This sign-in request has expired.', 409);
  }
  const { uiLanguage } = readMetadata(session);
  const visit = session.visit_digest ?? undefined;
  await acceptMessengerRegistration(env, session.sender_id, uiLanguage, { session, visit });
  const updated = await findSessionByRequestHash(env, session.request_hash);
  if (updated?.status !== 'approved' || updated.sender_id !== session.sender_id) {
    fail('This sign-in request has expired.', 409);
  }
}

async function decideProof(
  env: Env,
  session: AuthRequest,
  userId: string,
  status: 'approved' | 'denied',
): Promise<TelegramAuthDecisionResult> {
  const metadata = readMetadata(session);
  const owner = session.target_user_id;
  if (!owner || !session.session_hash || !metadata.uiLanguage || session.status !== 'pending') {
    fail('The decision is already final or this request is unavailable.', 409);
  }
  const recorded = await recordProofDecision(env, session, {
    owner,
    userId,
    cookieHash: session.session_hash,
    status,
  });
  if (!recorded) {
    fail('The account changed. Start linking again.', 409);
  }
  return {
    status,
    purpose: session.purpose === 'reauth' ? 'reauth' : 'unlink',
    uiLanguage: metadata.uiLanguage,
  };
}

export async function decideTelegramAuth(
  env: Env,
  challenge: string,
  userId: string,
  decision: unknown,
): Promise<TelegramAuthDecisionResult> {
  const { requestHash, session } = await loadChallengeSession(env, challenge, userId);
  if (session.sender_id !== userId) {
    fail('This request belongs to a different Telegram account.', 409);
  }
  if (decision !== 'approve' && decision !== 'deny') {
    fail('Invalid decision.');
  }
  const status = decision === 'approve' ? 'approved' : 'denied';
  if (session.purpose === 'reauth' || session.purpose === 'unlink') {
    return decideProof(env, session, userId, status);
  }
  const { uiLanguage } = readMetadata(session);
  const result =
    session.purpose === 'link' && status === 'approved'
      ? await completeLinkApproval(env, session, requestHash, userId)
      : await completeLoginDecision(env, session, requestHash, userId, status);
  return {
    ...result,
    purpose: session.purpose === 'link' ? 'link' : 'login',
    ...(uiLanguage ? { uiLanguage } : {}),
  };
}
