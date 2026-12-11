import { fail } from '../../shared/errors.js';
import { parse } from '../../shared/schemas.js';
import {
  SHORTCUT_IDEMPOTENCY_PATTERN,
  shortcutMessageRequestSchema,
  type ShortcutMessageRequest,
} from '../../shared/shortcut-api.js';
import { hash } from '../core/crypto.js';
import { isRecentSession } from '../core/session.js';
import type { Env, Session, User } from '../core/types.js';
import { BotStore } from '../models/bot.js';
import {
  claimShortcutTurnLease,
  isShortcutTokenActive,
  issueShortcutToken,
  releaseShortcutTurnLease,
  revokeShortcutToken,
  type ShortcutPrincipal,
} from '../models/shortcuts.js';
import { setUserTimeZoneIfUnset } from '../models/users.js';
import {
  createXai,
  DEFAULT_XAI_MODEL,
  DEFAULT_XAI_ROUTER_MODEL,
  PostDeliveryError,
  processScoringMessage,
  type ScoringMessageResult,
} from '../use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../use-cases/bot/service.js';
import { json, readBody } from './responses.js';

const SHORTCUT_BODY_MAX_BYTES = 12_000;
const SHORTCUT_LEASE_SECONDS = 95;

export async function rotateShortcutToken(
  env: Env,
  userId: string,
  session: Session,
): Promise<Response> {
  if (!isRecentSession(session, userId)) {
    fail('Sign in again before changing linked accounts.', 401);
  }
  const issued = await issueShortcutToken(env, userId);
  return json(issued);
}

export async function deleteShortcutToken(env: Env, userId: string): Promise<Response> {
  const status = await revokeShortcutToken(env, userId);
  return json(status);
}

async function resolveTurnId(request: Request, userId: string): Promise<string> {
  const key = request.headers.get('Idempotency-Key')?.trim();
  if (!key) {
    return `shortcut-${crypto.randomUUID()}`;
  }
  if (!SHORTCUT_IDEMPOTENCY_PATTERN.test(key)) {
    fail('Invalid Idempotency-Key header.', 400);
  }
  const digest = await hash(`${userId}:${key}`);
  return `shortcut-${digest.slice(0, 32)}`;
}

async function resolveShortcutProfile(
  env: Env,
  user: User,
  requestedTimeZone: string | undefined,
): Promise<User> {
  if (user.time_zone || !requestedTimeZone) {
    return user;
  }
  const timeZone = await setUserTimeZoneIfUnset(env, user.id, requestedTimeZone);
  return { ...user, time_zone: timeZone };
}

async function runShortcutTurn(
  env: Env,
  profile: User,
  tokenHash: string,
  turnId: string,
  payload: ShortcutMessageRequest,
  xaiKey: string,
): Promise<ScoringMessageResult> {
  const verifyToken = async (): Promise<void> => {
    const active = await isShortcutTokenActive(env, tokenHash);
    if (!active) {
      fail('Invalid or revoked shortcut token.', 401);
    }
  };
  const ai = createXai({
    key: xaiKey,
    model: env.XAI_MODEL || DEFAULT_XAI_MODEL,
    routerModel: env.XAI_ROUTER_MODEL || DEFAULT_XAI_ROUTER_MODEL,
    beforeRequest: verifyToken,
  });
  const bot = createDirectBotService(new BotStore(env, profile.id), profile, verifyToken);
  try {
    return await processScoringMessage({
      turnId,
      chatId: `shortcut:${profile.id}`,
      text: payload.text,
      bot,
      ai,
      appendLinks: false,
      ...(env.PUBLIC_URL ? { publicUrl: env.PUBLIC_URL } : {}),
      send: () => Promise.resolve(),
    });
  } catch (error) {
    if (error instanceof PostDeliveryError && error.delivered) {
      return error.delivered;
    }
    throw error;
  }
}

export async function postShortcutMessage(
  request: Request,
  env: Env,
  principal: ShortcutPrincipal,
): Promise<Response> {
  const rawBody = await readBody(request, SHORTCUT_BODY_MAX_BYTES);
  const payload = parse(shortcutMessageRequestSchema, rawBody);
  const turnId = await resolveTurnId(request, principal.user.id);
  const xaiKey = env.XAI_API_KEY?.trim();
  if (!xaiKey) {
    fail('Assistant is not configured.', 503);
  }
  const claimed = await claimShortcutTurnLease(env, principal.user.id, SHORTCUT_LEASE_SECONDS);
  if (!claimed) {
    fail('Too many requests. Try again later.', 429, { 'Retry-After': '5' });
  }
  try {
    const profile = await resolveShortcutProfile(env, principal.user, payload.timeZone);
    const outcome = await runShortcutTurn(
      env,
      profile,
      principal.tokenHash,
      turnId,
      payload,
      xaiKey,
    );
    return json({ reply: outcome.reply, links: outcome.links });
  } finally {
    await releaseShortcutTurnLease(env, principal.user.id);
  }
}
