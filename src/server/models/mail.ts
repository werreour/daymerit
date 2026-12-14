import { and, eq, gt, inArray, lte, lt, sql, type SQL } from 'drizzle-orm';
import { timestamp } from '../core/clock.js';
import { queueGeneration } from '../core/preview.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import { identityApprovals, mailJobs } from './orm/schema.js';

export type MailJob = typeof mailJobs.$inferSelect;
const NOTICE_TTL = 48 * 3600;
// Delays of 5, 10, 20, ... minutes capped at 4 hours put attempt 17 at ~45 hours.
const NOTICE_ATTEMPTS = 17;
const REQUEST_ATTEMPTS = 3;
const noticeKinds: MailJob['kind'][] = ['changed', 'removed', 'deleted'];
const isNotice = inArray(mailJobs.kind, noticeKinds);
const withinBudget = lt(
  mailJobs.attempts,
  sql`CASE WHEN ${isNotice} THEN ${NOTICE_ATTEMPTS} ELSE ${REQUEST_ATTEMPTS} END`,
);

// Called within the corresponding account mutation batch. No user ID or session
// reference survives deletion, only the one-use delivery envelope.
export function notificationStatement(
  env: Env,
  id: string,
  userId: string,
  notice: 'removed' | 'deleted' | { changedFrom: string },
  guard: SQL = sql`1`,
) {
  const now = timestamp();
  // The change batch has already replaced a.email by the time this insert runs.
  const kind = typeof notice === 'string' ? notice : 'changed';
  const recipient = typeof notice === 'string' ? sql`a.email` : notice.changedFrom;
  return prepareSql(
    env,
    sql`
  INSERT INTO mail_jobs(id,kind,email,language,generation,created_at,expires_at)
  SELECT ${id},${kind},${recipient},u.language,${queueGeneration(env)},${now},${now + NOTICE_TTL}
  FROM users u JOIN account_emails a ON a.user_id=u.id
  WHERE u.id=${userId} AND ${guard}`,
  );
}

export function activeMailApproval(env: Env, id: string) {
  return database(env)
    .select()
    .from(identityApprovals)
    .where(and(eq(identityApprovals.id, id), gt(identityApprovals.expires_at, timestamp())))
    .get();
}
export async function claimMailJob(env: Env, id: string, generation: string) {
  const db = database(env);
  const now = timestamp();
  const job = await db
    .update(mailJobs)
    .set({ attempts: sql`attempts + 1`, lease_until: now + 30 })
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
    const retryAt = timestamp() + delay;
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
  const now = timestamp();
  await database(env)
    .insert(mailJobs)
    .values({
      ...input,
      dispatched: 1,
      id,
      generation: queueGeneration(env),
      created_at: now,
      expires_at: now + 600,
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
  const now = timestamp();

  const consume = env.DB.prepare(
    `DELETE FROM identity_approvals WHERE id=? AND cookie_hash=? AND user_id=? AND email=? AND target=?
    AND expires_at>? AND EXISTS(SELECT 1 FROM account_emails WHERE user_id=? AND email=?)`,
  ).bind(
    change.challenge,
    change.cookieHash,
    change.userId,
    change.source,
    change.email,
    now,
    change.userId,
    change.source,
  );
  const record = env.DB.prepare(
    `
    INSERT INTO mail_jobs(id,kind,email,language,user_id,source_email,generation,created_at,expires_at)
    SELECT ?,'change_email',?,?,?,?,?,?,? WHERE changes()=1 RETURNING id`,
  ).bind(
    id,
    change.email,
    change.language,
    change.userId,
    change.source,
    queueGeneration(env),
    now,
    now + 600,
  );
  const [, inserted] = await env.DB.batch([consume, record]);
  return inserted?.results.length ? id : null;
}
export async function pendingMailJobs(env: Env) {
  const db = database(env);
  const now = timestamp();
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM identity_approvals WHERE id IN (SELECT id FROM identity_approvals WHERE expires_at<=? ORDER BY expires_at LIMIT 500)',
    ).bind(now),
    env.DB.prepare(
      'DELETE FROM mail_jobs WHERE id IN (SELECT id FROM mail_jobs WHERE expires_at<=? ORDER BY expires_at LIMIT 500)',
    ).bind(now),
  ]);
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
