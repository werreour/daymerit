import { asUser, userFields } from './orm/user-fields.js';
import { and, eq, isNull, lte, notExists, gt, sql } from 'drizzle-orm';
import {
  SHORTCUT_TOKEN_PREFIX,
  type ShortcutIssued,
  type ShortcutStatus,
} from '../../shared/shortcut-api.js';
import { hash } from '../core/crypto.js';
import { randomSecret } from '../core/passwords.js';
import type { Env, User } from '../core/types.js';
import { database } from './orm/client.js';
import {
  accountEmails,
  requestLimits,
  shortcutLeases,
  shortcutTokens,
  users,
} from './orm/schema.js';

export interface ShortcutPrincipal {
  user: User;
  tokenHash: string;
  replayScope: string;
}

export function legacyLeaseKey(userId: string) {
  return `shortcut-inflight:${userId}`;
}

export async function issueShortcutToken(
  env: Pick<Env, 'DB'>,
  userId: string,
): Promise<ShortcutIssued> {
  const token = `${SHORTCUT_TOKEN_PREFIX}${randomSecret()}`;
  const tokenHash = await hash(token);
  const createdAt = Date.now();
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
    createdAt: Math.floor(createdAt / 1000),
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
      user: userFields,
      replayScope: users.replay_scope,
      last_used_at: shortcutTokens.last_used_at,
    })
    .from(shortcutTokens)
    .innerJoin(users, eq(users.id, shortcutTokens.user_id))
    .where(and(eq(shortcutTokens.token_hash, tokenHash), notExists(unverifiedEmail)))
    .get();
  if (!row) {
    return null;
  }
  const now = Date.now();
  if (row.last_used_at === null || now - row.last_used_at >= 60_000) {
    await db
      .update(shortcutTokens)
      .set({ last_used_at: now })
      .where(eq(shortcutTokens.token_hash, tokenHash))
      .run();
  }
  return {
    tokenHash,
    replayScope: row.replayScope ?? row.user.id,
    user: asUser(row.user),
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
): Promise<string | null> {
  const db = database(env);
  const now = Date.now();
  const claimId = crypto.randomUUID();
  const deadline = now + leaseSeconds * 1000;
  const legacyLock = db
    .select({ key: requestLimits.key })
    .from(requestLimits)
    .where(and(eq(requestLimits.key, legacyLeaseKey(userId)), gt(requestLimits.reset_at, now)));
  const acquired = await db
    .insert(shortcutLeases)
    .select((qb) =>
      qb
        .select({
          user_id: users.id,
          claim_id: sql<string>`${claimId}`.as('claim_id'),
          deadline: sql<number>`${deadline}`.as('deadline'),
        })
        .from(users)
        .where(and(eq(users.id, userId), notExists(legacyLock))),
    )
    .onConflictDoUpdate({
      target: shortcutLeases.user_id,
      set: { claim_id: claimId, deadline },
      setWhere: lte(shortcutLeases.deadline, now),
    })
    .returning({ id: shortcutLeases.claim_id })
    .get();
  return acquired?.id ?? null;
}

export async function releaseShortcutTurnLease(
  env: Pick<Env, 'DB'>,
  userId: string,
  claimId: string,
): Promise<void> {
  await database(env)
    .delete(shortcutLeases)
    .where(and(eq(shortcutLeases.user_id, userId), eq(shortcutLeases.claim_id, claimId)))
    .run();
}
