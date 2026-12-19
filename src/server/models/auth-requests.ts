import { databaseNow } from './orm/dates.js';
import { messengerFor, type Messenger } from '../core/messenger.js';
import { and, exists, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { database } from './orm/client.js';
import { authRequests, linkedAccounts, users } from './orm/schema.js';
import type { Env, AuthRequest } from '../core/types.js';
import { PENDING_MS } from './sessions.js';

export async function insertPendingLinkSession(
  env: Env,
  record: {
    sessionHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    targetUserId: string;
    channel?: Messenger;
  },
): Promise<void> {
  await database(env)
    .insert(authRequests)
    .values({
      session_hash: record.sessionHash,
      request_hash: record.requestHash,
      pending_until: record.now + PENDING_MS,
      expires_at: record.now + PENDING_MS,
      created_at: record.now,
      metadata: record.metadata,
      provider: record.channel ?? 'telegram',
      purpose: 'link',
      target_user_id: record.targetUserId,
    })
    .run();
}

export async function findSessionByRequestHash(
  env: Env,
  requestHash: string,
): Promise<AuthRequest | null> {
  const session = await database(env)
    .select()
    .from(authRequests)
    .where(eq(authRequests.request_hash, requestHash))
    .get();
  return session ?? null;
}

export async function findLinkSessionStatus(
  env: Env,
  requestHash: string,
  userId: string,
  channel: Messenger = 'telegram',
): Promise<{
  status: string;
  pending_until: number;
  choice: string | null;
  calendarConflict: number | null;
} | null> {
  const session = await database(env)
    .select({
      status: authRequests.status,
      choice: authRequests.choice,
      calendarConflict: authRequests.calendar_conflict,
      pending_until: authRequests.pending_until,
    })
    .from(authRequests)
    .where(
      and(
        eq(authRequests.request_hash, requestHash),
        eq(authRequests.purpose, 'link'),
        eq(authRequests.provider, channel),
        or(eq(authRequests.target_user_id, userId), eq(authRequests.user_id, userId)),
      ),
    )
    .get();
  return session ?? null;
}

export async function claimPendingSessionForTelegram(
  env: Env,
  requestHash: string,
  telegramUserId: string,
): Promise<void> {
  await database(env)
    .update(authRequests)
    .set({ sender_id: telegramUserId })
    .where(
      and(
        eq(authRequests.request_hash, requestHash),
        eq(authRequests.provider, messengerFor(telegramUserId)),
        eq(authRequests.status, 'pending'),
        or(isNull(authRequests.sender_id), eq(authRequests.sender_id, telegramUserId)),
      ),
    )
    .run();
}

export function hasMessengerRegistration(
  db: ReturnType<typeof database>,
  sender: string,
  accountId: string,
  accepted: boolean,
) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .innerJoin(users, eq(users.id, linkedAccounts.user_id))
      .where(
        and(
          eq(linkedAccounts.provider, messengerFor(sender)),
          eq(linkedAccounts.provider_id, sender),
          eq(users.id, accountId),
          eq(users.terms_accepted, accepted),
        ),
      ),
  );
}

export function pendingAgreement(requestHash: string, sender: string) {
  return and(
    eq(authRequests.request_hash, requestHash),
    eq(authRequests.purpose, 'login'),
    eq(authRequests.provider, messengerFor(sender)),
    eq(authRequests.sender_id, sender),
    eq(authRequests.status, 'pending'),
    sql`${authRequests.approved_at} IS NOT NULL`,
    gt(authRequests.pending_until, databaseNow),
    gt(authRequests.expires_at, databaseNow),
  );
}

export async function cancelMessengerRegistration(env: Env, session: AuthRequest) {
  if (session.sender_id && session.cookie_hash) {
    await database(env)
      .delete(authRequests)
      .where(pendingAgreement(session.request_hash, session.sender_id))
      .run();
  }
}

export async function recordLoginDecision(
  env: Env,
  record: {
    requestHash: string;
    telegramUserId: string;
    status: 'approved' | 'denied' | 'pending';
    approvedAt: number | null;
    expiresAt: number;
    userId: string | null;
    now: number;
  },
): Promise<void> {
  const db = database(env);
  await db
    .update(authRequests)
    .set({
      status: record.status,
      visit_digest: record.status === 'pending' ? authRequests.visit_digest : null,
      approved_at: record.approvedAt,
      expires_at: record.status === 'approved' ? record.expiresAt : authRequests.pending_until,
      user_id: record.userId,
    })
    .where(
      and(
        eq(authRequests.request_hash, record.requestHash),
        eq(authRequests.provider, messengerFor(record.telegramUserId)),
        eq(authRequests.sender_id, record.telegramUserId),
        eq(authRequests.status, 'pending'),
        gt(authRequests.pending_until, record.now),
        isNull(authRequests.approved_at),
        record.userId
          ? hasMessengerRegistration(
              db,
              record.telegramUserId,
              record.userId,
              record.status === 'approved',
            )
          : undefined,
      ),
    )
    .run();
}

export async function denyDiscordRequest(env: Env, requestHash: string, conflict = false) {
  await database(env)
    .update(authRequests)
    // The callback closes before the initiating browser can read the failure.
    .set({
      status: 'denied',
      ...(conflict ? { calendar_conflict: 1 } : {}),
    })
    .where(
      and(
        eq(authRequests.request_hash, requestHash),
        eq(authRequests.provider, 'discord'),
        eq(authRequests.status, 'pending'),
        isNull(authRequests.approved_at),
      ),
    )
    .run();
}
