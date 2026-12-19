import { insertWhen } from './orm/insert-when.js';
import { and, eq, exists, gt, gte, isNotNull, inArray, lte, lt, sql, type SQL } from 'drizzle-orm';
import { RECENT_AUTH_MS } from '../core/session.js';
import { queueGeneration } from '../core/preview.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import {
  accountEmails,
  browserSessions,
  identityApprovals,
  mailJobs,
  users,
} from './orm/schema.js';

export type MailJob = typeof mailJobs.$inferSelect;
const NOTICE_TTL = 48 * 3_600_000;
// Delays of 5, 10, 20, ... minutes capped at 4 hours put attempt 17 at ~45 hours.
const NOTICE_ATTEMPTS = 17;
const REQUEST_ATTEMPTS = 3;
const noticeKinds: MailJob['kind'][] = ['changed', 'removed'];
const isNotice = inArray(mailJobs.kind, noticeKinds);
const withinBudget = lt(
  mailJobs.attempts,
  sql`CASE WHEN ${isNotice} THEN ${NOTICE_ATTEMPTS} ELSE ${REQUEST_ATTEMPTS} END`,
);

// Keep ordinary notices retryable and owned even after an email is removed.
export function notificationStatement(
  env: Env,
  id: string,
  userId: string,
  notice: 'removed' | { changedFrom: string },
  guard: SQL = sql`1`,
) {
  const now = Date.now();
  // The change batch has already replaced the address when this runs.
  const removal = typeof notice === 'string';
  const source = sql`${users} JOIN ${accountEmails} ON ${eq(accountEmails.user_id, users.id)}`;
  return prepareSql(
    env,
    insertWhen(
      mailJobs,
      {
        id,
        kind: removal ? notice : 'changed',
        email: removal ? sql`${accountEmails.email}` : notice.changedFrom,
        language: sql`${users.language}`,
        user_id: userId,
        generation: queueGeneration(env),
        created_at: now,
        expires_at: now + NOTICE_TTL,
      },
      and(eq(users.id, userId), guard)!,
      source,
    ),
  );
}

export function activeMailApproval(env: Env, id: string) {
  return database(env)
    .select()
    .from(identityApprovals)
    .where(and(eq(identityApprovals.id, id), gt(identityApprovals.expires_at, Date.now())))
    .get();
}
export async function claimMailJob(env: Env, id: string, generation: string) {
  const db = database(env);
  const now = Date.now();
  const job = await db
    .update(mailJobs)
    .set({ attempts: sql`${mailJobs.attempts} + 1`, lease_until: now + 30_000 })
    .where(
      and(
        eq(mailJobs.id, id),
        eq(mailJobs.generation, generation),
        gt(mailJobs.expires_at, now),
        withinBudget,
        lte(mailJobs.lease_until, now),
      ),
    )
    .returning()
    .get();
  if (!job) {
    // A previous invocation may have disappeared after claiming the job.
    // Ask the queue to redeliver after the bounded claim, never ack its only copy.
    const pending = await db
      .select({ notice: isNotice })
      .from(mailJobs)
      .where(
        and(
          eq(mailJobs.id, id),
          eq(mailJobs.generation, generation),
          gt(mailJobs.expires_at, now),
          gt(mailJobs.lease_until, now),
        ),
      )
      .get();
    // Cron owns redelivery for notices, including an expired consumer lease.
    if (pending && !pending.notice) {
      throw Error('Account message delivery in progress.');
    }
    return;
  }
  return job;
}
export async function settleMailJob(env: Env, job: MailJob, failed: boolean) {
  const db = database(env);
  const owned = and(
    eq(mailJobs.id, job.id),
    eq(mailJobs.generation, job.generation),
    eq(mailJobs.attempts, job.attempts),
  );
  if (failed && noticeKinds.includes(job.kind)) {
    const delay = Math.min(300 * 2 ** (job.attempts - 1), 4 * 3600);
    const retryAt = Date.now() + delay * 1000;
    if (job.attempts < NOTICE_ATTEMPTS && retryAt < job.expires_at) {
      await db.update(mailJobs).set({ dispatched: 0, lease_until: retryAt }).where(owned);
      return 'deferred';
    }
  } else if (failed && job.attempts < REQUEST_ATTEMPTS) {
    await db.update(mailJobs).set({ lease_until: 0 }).where(owned);
    return;
  }
  await db.delete(mailJobs).where(owned);
}
export async function insertMailJob(
  env: Env,
  input: Pick<MailJob, 'kind' | 'email' | 'language'> &
    Partial<Pick<MailJob, 'id' | 'source_email' | 'user_id' | 'visit_digest'>>,
) {
  const id = input.id ?? crypto.randomUUID();
  const now = Date.now();
  const db = database(env);
  const owner = db
    .select({ id: accountEmails.user_id })
    .from(accountEmails)
    .where(eq(accountEmails.email, input.email));
  await db.insert(mailJobs).values({
    ...input,
    user_id:
      input.kind === 'register' || input.kind === 'reset' ? sql`${owner}` : (input.user_id ?? null),
    dispatched: 1,
    id,
    generation: queueGeneration(env),
    created_at: now,
    expires_at: now + 600_000,
  });
  return id;
}
export function cancelMailJob(env: Env, id: string) {
  return database(env).delete(mailJobs).where(eq(mailJobs.id, id)).run();
}
export function markDispatched(env: Env, id: string) {
  // A notice stays in the recoverable outbox until a consumer settles it.
  // A late producer acknowledgement must never cancel a scheduled retry.
  return database(env)
    .update(mailJobs)
    .set({ dispatched: 1 })
    .where(and(eq(mailJobs.id, id), eq(mailJobs.kind, 'change_email')))
    .run();
}
// Committing a single-use approval also records the next verification step.
// The scheduled outbox can resume it if the producer disappears before send.
export async function recordApprovedChange(
  env: Env,
  change: {
    challenge: string;
    cookieHash: string;
    userId: string;
    email: string;
    source: string;
    language: string;
  },
) {
  const id = crypto.randomUUID();
  const now = Date.now();

  const db = database(env);
  const a = identityApprovals;
  const source = db
    .select({ one: sql`1` })
    .from(accountEmails)
    .where(
      and(
        eq(accountEmails.user_id, change.userId),
        eq(accountEmails.email, change.source),
        isNotNull(accountEmails.verified_at),
      ),
    );
  const recent = db
    .select({ one: sql`1` })
    .from(browserSessions)
    .where(
      and(
        eq(browserSessions.cookie_hash, change.cookieHash),
        eq(browserSessions.user_id, change.userId),
        gt(browserSessions.expires_at, now),
        gte(browserSessions.approved_at, now - RECENT_AUTH_MS),
      ),
    );
  const consume = prepareSql(
    env,
    db
      .delete(a)
      .where(
        and(
          eq(a.id, change.challenge),
          eq(a.cookie_hash, change.cookieHash),
          eq(a.user_id, change.userId),
          eq(a.email, change.source),
          eq(a.target, change.email),
          gt(a.expires_at, now),
          exists(source),
          exists(recent),
        ),
      ),
  );
  const job = insertWhen(
    mailJobs,
    {
      id,
      kind: 'change_email',
      email: change.email,
      language: change.language,
      user_id: change.userId,
      source_email: change.source,
      generation: queueGeneration(env),
      created_at: now,
      expires_at: now + 600_000,
    },
    sql`changes()=1`,
  );
  const record = prepareSql(env, sql`${job} RETURNING id`);
  const [, inserted] = await env.DB.batch([consume, record]);
  return inserted?.results.length ? id : null;
}
export async function pendingMailJobs(env: Env) {
  const db = database(env);
  const now = Date.now();
  return db
    .select({ id: mailJobs.id })
    .from(mailJobs)
    .where(
      and(
        eq(mailJobs.dispatched, 0),
        withinBudget,
        lte(mailJobs.lease_until, now),
        eq(mailJobs.generation, queueGeneration(env)),
        gt(mailJobs.expires_at, now),
      ),
    )
    .orderBy(mailJobs.lease_until)
    .limit(50);
}
