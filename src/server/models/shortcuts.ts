import { and, eq, isNull, lte, notExists } from 'drizzle-orm';
import {
  SHORTCUT_TOKEN_PREFIX,
  type ShortcutIssued,
  type ShortcutStatus,
} from '../../shared/shortcut-api.js';
import { timestamp } from '../core/clock.js';
import { hash } from '../core/crypto.js';
import { randomSecret } from '../core/passwords.js';
import type { Env, User } from '../core/types.js';
import { database } from './orm/client.js';
import { accountEmails, requestLimits, shortcutTokens, users } from './orm/schema.js';

export interface ShortcutPrincipal {
  user: User;
  tokenHash: string;
}

const INFLIGHT_KEY_PREFIX = 'shortcut-inflight:';

export async function issueShortcutToken(
  env: Pick<Env, 'DB'>,
  userId: string,
): Promise<ShortcutIssued> {
  const token = `${SHORTCUT_TOKEN_PREFIX}${randomSecret()}`;
  const tokenHash = await hash(token);
  const createdAt = timestamp();
  await database(env)
    .insert(shortcutTokens)
    .values({
      user_id: userId,
      token_hash: tokenHash,
      created_at: createdAt,
      last_used_at: null,
    })
    .onConflictDoUpdate({
      target: shortcutTokens.user_id,
      set: {
        token_hash: tokenHash,
        created_at: createdAt,
        last_used_at: null,
      },
    })
    .run();
  return {
    configured: true,
    token,
    createdAt,
    lastUsedAt: null,
  };
}

export async function revokeShortcutToken(
  env: Pick<Env, 'DB'>,
  userId: string,
): Promise<ShortcutStatus> {
  await database(env).delete(shortcutTokens).where(eq(shortcutTokens.user_id, userId)).run();
  return { configured: false, createdAt: null, lastUsedAt: null };
}

export async function authenticateShortcutToken(
  env: Env,
  tokenHash: string,
): Promise<ShortcutPrincipal | null> {
  const db = database(env);
  const unverifiedEmail = db
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, users.id), isNull(accountEmails.verified_at)));
  const row = await db
    .select({
      id: users.id,
      language: users.language,
      time_zone: users.time_zone,
      created_at: users.created_at,
      last_used_at: shortcutTokens.last_used_at,
    })
    .from(shortcutTokens)
    .innerJoin(users, eq(users.id, shortcutTokens.user_id))
    .where(and(eq(shortcutTokens.token_hash, tokenHash), notExists(unverifiedEmail)))
    .get();
  if (!row) {
    return null;
  }
  const now = timestamp();
  if (row.last_used_at === null || now - row.last_used_at >= 60) {
    await db
      .update(shortcutTokens)
      .set({ last_used_at: now })
      .where(eq(shortcutTokens.token_hash, tokenHash))
      .run();
  }
  return {
    tokenHash,
    user: {
      id: row.id,
      language: row.language,
      time_zone: row.time_zone,
      created_at: row.created_at,
    },
  };
}

export async function isShortcutTokenActive(
  env: Pick<Env, 'DB'>,
  tokenHash: string,
): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: shortcutTokens.user_id })
    .from(shortcutTokens)
    .where(eq(shortcutTokens.token_hash, tokenHash))
    .get();
  return Boolean(row);
}

export async function claimShortcutTurnLease(
  env: Pick<Env, 'DB'>,
  userId: string,
  leaseSeconds: number,
): Promise<boolean> {
  const now = timestamp();
  const key = `${INFLIGHT_KEY_PREFIX}${userId}`;
  const result = await database(env)
    .insert(requestLimits)
    .values({ key, count: 1, reset_at: now + leaseSeconds })
    .onConflictDoUpdate({
      target: requestLimits.key,
      set: { count: 1, reset_at: now + leaseSeconds },
      where: lte(requestLimits.reset_at, now),
    })
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function releaseShortcutTurnLease(
  env: Pick<Env, 'DB'>,
  userId: string,
): Promise<void> {
  const key = `${INFLIGHT_KEY_PREFIX}${userId}`;
  await database(env).delete(requestLimits).where(eq(requestLimits.key, key)).run();
}
