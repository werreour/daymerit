import { createAccountId } from '../../core/account-id.js';
import { failCode, HttpError } from '../../../shared/errors.js';
import { text } from '../../../shared/schemas.js';
import { sameSecret } from '../../core/crypto.js';
import { clientProof, wrapClientHash } from '../../core/passwords.js';
import type { EmailAccount, Env, Session } from '../../core/types.js';

import { reserveD1Limits } from '../../models/rate-limits.js';
import { accountExists } from '../../models/users.js';
import {
  attachmentStatements,
  type Challenge,
  changeEmailStatements,
  consumeChallengeStatement,
  consumeOwnedChallengeStatement,
  findAccountEmailByUserId,
  findActiveChallenge,
  findEmailAccount,
  recoveryStatements,
  registrationStatements,
  verificationStatements,
} from './email-challenges.js';
import { requireRecentAccountSession } from '../../core/session.js';
import { allowPreviewEmail } from '../../core/preview.js';
import { dispatchNotice } from './mail-queue.js';
interface ChallengeContext {
  challenge: Challenge;
  existing: EmailAccount | null;
  currentEmail: EmailAccount | null;
  verifyPassword: boolean;
  settingPassword: boolean;
  requiresPassword: boolean;
  salt: string;
}

async function validateChallengeOwner(
  env: Env,
  challenge: Challenge,
  existing: EmailAccount | null,
) {
  if (challenge.purpose === 'register') {
    return null;
  }
  if (!challenge.user_id) {
    failCode('INVALID_LINK', 410);
  }
  const active = await accountExists(env, challenge.user_id);
  if (!active) {
    failCode('INVALID_LINK', 410);
  }
  if (challenge.purpose === 'verify' || challenge.purpose === 'reset') {
    if (existing?.user_id !== challenge.user_id) {
      failCode('INVALID_LINK', 410);
    }
  }
  if (challenge.purpose !== 'change_email') {
    return null;
  }
  const current = await findAccountEmailByUserId(env, challenge.user_id);
  if (
    !current?.verified_at ||
    current.email !== challenge.source_email ||
    current.email === challenge.email
  ) {
    failCode('INVALID_LINK', 410);
  }
  if (existing) {
    failCode('EMAIL_TAKEN', 409, undefined, 'This email is already linked. Sign in instead.');
  }
  return current;
}

async function loadChallengeContext(
  env: Env,
  input: Record<string, unknown>,
): Promise<ChallengeContext> {
  const token = text(input.token, 100, 'Link');
  if (!/^[\w-]{43}$/.test(token)) {
    failCode('INVALID_LINK', 410);
  }
  const challenge = await findActiveChallenge(env, token);
  if (!challenge || !allowPreviewEmail(env, challenge.email)) {
    failCode('INVALID_LINK', 410);
  }
  const existing = await findEmailAccount(env, challenge.email);
  const currentEmail = await validateChallengeOwner(env, challenge, existing);
  const verifyPassword = challenge.purpose === 'verify';
  const requiresPassword = challenge.purpose !== 'change_email';
  const settingPassword = requiresPassword && !verifyPassword;
  const salt = !requiresPassword
    ? ''
    : verifyPassword && existing
      ? existing.salt
      : challenge.password_salt;
  if (requiresPassword && !salt) {
    failCode(
      'INVALID_LINK',
      410,
      undefined,
      'This link is invalid or has expired. Request a new link.',
    );
  }
  return {
    challenge,
    existing,
    currentEmail,
    verifyPassword,
    settingPassword,
    requiresPassword,
    salt,
  };
}

async function verifyExistingPasswordProof(env: Env, context: ChallengeContext, digest: string) {
  if (!context.verifyPassword) {
    return;
  }
  // A verification link requiring the existing password has an independent
  // proof window. Exhausted login or reset-send buckets cannot block it.
  const limit = await reserveD1Limits(env, [
    { key: `verify-proof:${context.challenge.hash}`, limit: 10, seconds: 900 },
  ]);
  if (!limit.allowed) {
    failCode('RATE_LIMITED', 429, { 'Retry-After': String(limit.retryAfter) });
  }
  const account = context.existing;
  const matches =
    account &&
    account.user_id === context.challenge.user_id &&
    sameSecret(digest, account.password_hash);
  if (!matches) {
    failCode('INVALID_CREDENTIALS', 401);
  }
}

function buildCompletionStatements(
  env: Env,
  context: ChallengeContext,
  userId: string,
  digest: string | null,
  now: number,
  noticeId: string,
): D1PreparedStatement[] {
  const { challenge, existing, currentEmail, verifyPassword, salt } = context;
  if (challenge.purpose === 'change_email') {
    if (!currentEmail || currentEmail.user_id !== userId || !currentEmail.verified_at) {
      failCode('INVALID_LINK', 410);
    }
    const targetDigest = currentEmail.password_hash;
    const targetSalt = currentEmail.salt;
    if (!targetDigest || !targetSalt) {
      failCode('INVALID_LINK', 410);
    }
    return [
      ...changeEmailStatements(
        env,
        challenge,
        currentEmail,
        userId,
        targetDigest,
        targetSalt,
        now,

        noticeId,
      ),
      consumeOwnedChallengeStatement(env, challenge, userId, targetDigest, targetSalt, now),
    ];
  }
  if (!digest) {
    failCode('INVALID_LINK', 410);
  }
  if (challenge.purpose === 'register') {
    return [
      ...registrationStatements(env, challenge, userId, digest, salt, now),
      consumeChallengeStatement(env, userId, challenge.hash, now),
    ];
  }
  if (challenge.purpose === 'attach') {
    return [
      ...attachmentStatements(env, challenge, userId, digest, salt, now),
      consumeOwnedChallengeStatement(env, challenge, userId, digest, salt, now),
    ];
  }
  if (!existing || existing.user_id !== userId) {
    failCode('INVALID_LINK', 410);
  }
  const updates = verifyPassword
    ? verificationStatements(env, challenge, userId, digest, salt, now)
    : recoveryStatements(env, challenge, userId, digest, salt, now);
  return [...updates, consumeOwnedChallengeStatement(env, challenge, userId, digest, salt, now)];
}

export async function inspectChallenge(env: Env, input: Record<string, unknown>) {
  const { challenge, salt, settingPassword, requiresPassword } = await loadChallengeContext(
    env,
    input,
  );
  return {
    purpose: challenge.purpose,
    language: challenge.language,
    salt,
    settingPassword,
    requiresPassword,
    ...(challenge.purpose === 'change_email' ? { email: challenge.email } : {}),
  };
}

async function completeChallengeBatch(env: Env, statements: D1PreparedStatement[]): Promise<void> {
  try {
    const results = await env.DB.batch(statements);
    if (!results.at(-1)?.results.length) {
      failCode('INVALID_LINK', 410);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
      failCode('EMAIL_TAKEN', 409, undefined, 'This email is already linked. Sign in instead.');
    }
    throw error;
  }
}

interface SignInIntent {
  userId: string;
  method: string;
  approvedAt?: number | undefined;
  revokeOtherSessions?: boolean;
}

export async function completeChallenge(
  env: Env,
  input: Record<string, unknown>,
  callerSession: Session | null,
): Promise<SignInIntent> {
  const context = await loadChallengeContext(env, input);
  if (context.challenge.purpose === 'register' && input.termsAccepted !== true) {
    failCode('AGREEMENT_REQUIRED', 400);
  }
  if (context.challenge.purpose === 'attach' || context.challenge.purpose === 'change_email') {
    requireRecentAccountSession(callerSession, context.challenge.user_id ?? '');
  }
  let digest: string | null = null;
  if (context.requiresPassword) {
    const proof = clientProof(input.clientHash);
    digest = await wrapClientHash(env, proof);
    await verifyExistingPasswordProof(env, context, digest);
  }
  const userId = context.challenge.user_id || createAccountId();
  const noticeId = crypto.randomUUID();
  const statements = buildCompletionStatements(env, context, userId, digest, Date.now(), noticeId);
  await completeChallengeBatch(env, statements);
  if (context.challenge.purpose === 'change_email') {
    const method = callerSession?.auth_method || 'email';
    const approvedAt = callerSession?.approved_at ?? undefined;
    await dispatchNotice(env, noticeId);
    return { userId, method, approvedAt, revokeOtherSessions: true };
  }
  return { userId, method: 'email' };
}
