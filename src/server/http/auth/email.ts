import { normalizeLanguage } from '../../../shared/i18n/languages.js';
import { visitDigest } from '../../models/campaign.js';
import { failCode, fail } from '../../../shared/errors.js';

import { hash, sameSecret } from '../../core/crypto.js';
import { clientProof, decoySalt, randomSecret, wrapClientHash } from '../../core/passwords.js';
import type { Env } from '../../core/types.js';
import { createApprovedSession, sessionSeconds } from '../../models/sessions.js';
import { findUser, profileForUser } from '../../models/users.js';

import {
  emailValue,
  findEmailAccount,
  listLocalEmailPreview,
} from '../../use-cases/auth/email-challenges.js';
import { inspectChallenge, completeChallenge } from '../../use-cases/auth/email-completion.js';
import { queueMail } from '../../use-cases/auth/mail-queue.js';
import { localMail } from '../../use-cases/auth/mail.js';
import { enforceAuthLoginLimits, enforceMailSendLimits } from '../middlewares/rate-limit.js';
import { browserSession, sessionHeaders } from '../middlewares/session.js';

import { json, readBody } from '../responses.js';

async function signIn(
  request: Request,
  env: Env,
  userId: string,
  method = 'email',
  options?: { approvedAt?: number | undefined; revokeOtherSessions?: boolean | undefined },
): Promise<Response> {
  const account = await findUser(env, userId);
  if (!account) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  if (env.dashboard && env.dashboard.owner !== userId) {
    failCode('INVALID_CREDENTIALS', 401);
  }
  const previous = await browserSession(request, env);
  const cookie = randomSecret();
  const now = Date.now();
  await createApprovedSession(
    env,
    {
      cookieHash: await hash(cookie),
      now,
      approvedAt: options?.approvedAt,
      userId,
      authMethod: method,
    },
    {
      replaceCookieHash: previous?.cookie_hash,
      revokeOtherSessionsForUser: options?.revokeOtherSessions ? userId : undefined,
    },
  );
  const user = env.dashboard ? undefined : await profileForUser(env, account);
  return json(
    { status: 'approved', user },
    200,
    sessionHeaders(request, env, cookie, sessionSeconds(env)),
  );
}

export async function readEmailPreview(request: Request, env: Env): Promise<Response> {
  if (!localMail(request, env)) {
    fail('Route not found.', 404);
  }
  const messages = await listLocalEmailPreview(env);
  return json({ messages });
}

export async function inspectEmailChallenge(request: Request, env: Env) {
  return json(await inspectChallenge(env, await readBody(request)));
}
export async function completeEmailChallenge(request: Request, env: Env) {
  const state = await browserSession(request, env);
  const intent = await completeChallenge(
    env,
    await readBody(request),
    state && !('status' in state) ? state : null,
  );
  return signIn(request, env, intent.userId, intent.method, intent);
}
export async function sendRegistrationOrVerification(
  request: Request,
  env: Env,
): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  const language = normalizeLanguage(input.language);
  await enforceMailSendLimits(request, env, email, false);
  await queueMail(env, {
    email,
    language,
    kind: 'register',
    visit_digest: await visitDigest(env, input.campaign),
  });
  return json({ status: 'check_email' }, 202);
}

export async function sendPasswordReset(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  const language = normalizeLanguage(input.language);
  // Apply identical send limits before account lookup so unknown addresses share the same quota.
  await enforceMailSendLimits(request, env, email, true);
  await queueMail(env, { email, language, kind: 'reset' });
  return json({ status: 'check_email' }, 202);
}

export async function readPasswordInit(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  const existing = await findEmailAccount(env, email);
  const salt =
    existing?.password_scheme === 'pbkdf2-hmac-v1' ? existing.salt : await decoySalt(env, email);
  return json({ salt });
}

export async function loginWithEmail(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  await enforceAuthLoginLimits(request, env, email);
  const existing = await findEmailAccount(env, email);
  const digest = await wrapClientHash(env, clientProof(input.clientHash));
  if (
    !existing ||
    existing.password_scheme !== 'pbkdf2-hmac-v1' ||
    !sameSecret(digest, existing.password_hash) ||
    (env.dashboard && !existing.verified_at)
  ) {
    failCode('INVALID_CREDENTIALS', 401);
  }
  if (!existing.verified_at) {
    return json({ status: 'verification_required' }, 403);
  }
  return signIn(request, env, existing.user_id);
}
