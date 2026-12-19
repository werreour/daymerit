import { and, eq, inArray, lte, notExists, sql } from 'drizzle-orm';
import type { AnySQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import {
  botTurns,
  scoringWork,
  browserSessions,
  authRequests,
  emailChallenges,
  identityApprovals,
  localEmailPreview,
  mailJobs,
  oauthCodes,
  oauthTokens,
  requestLimits,
  shortcutLeases,
  messengerDeliveries,
} from './orm/schema.js';

export const EXPIRY_BATCH = 500;
const MAX_PASSES = 20;
const DAY = 86_400_000;

function expiryQueries(env: Pick<Env, 'DB'>, now: number) {
  const db = database(env);
  function expire(table: SQLiteTable, deadline: AnySQLiteColumn, until = now) {
    const expired = db
      .select({ key: sql`rowid` })
      .from(table)
      .where(lte(deadline, until))
      .orderBy(deadline)
      .limit(EXPIRY_BATCH);
    return prepareSql(env, db.delete(table).where(inArray(sql`rowid`, expired)));
  }
  return {
    limits: expire(requestLimits, requestLimits.reset_at),
    tokens: expire(oauthTokens, oauthTokens.expires_at),
    codes: expire(oauthCodes, oauthCodes.expires_at),
    sessions: expire(browserSessions, browserSessions.expires_at),
    pending: expire(authRequests, authRequests.expires_at),
    challenges: expire(emailChallenges, emailChallenges.expires_at),
    approvals: expire(identityApprovals, identityApprovals.expires_at),
    mail: expire(mailJobs, mailJobs.expires_at),
    shortcuts: expire(shortcutLeases, shortcutLeases.deadline, now),
    previews: expire(localEmailPreview, localEmailPreview.created_at, now - DAY),
  };
}

interface ReceiptKey {
  age: number;
  status: string;
  position: number;
}

// Both statements see the same indexed page in one batch. Advance by rows
// examined, including any that live turns or queued work still reference.
function receiptPage(env: Pick<Env, 'DB'>, now: number, cursor?: ReceiptKey) {
  const db = database(env);
  const receipts = messengerDeliveries;
  const row = sql<number>`rowid`;
  const due = and(
    sql`${receipts.status} IN ('done','failed','rejected')`,
    lte(receipts.updated_at, now - 30 * DAY),
    cursor &&
      sql`(${receipts.updated_at},${receipts.status},rowid)>(${cursor.age},${cursor.status},${cursor.position})`,
  );
  const page = db
    .select({
      key: row.as('position'),
      age: sql<number>`${receipts.updated_at}`.as('age'),
      status: receipts.status,
    })
    .from(receipts)
    .where(due)
    .orderBy(receipts.updated_at, receipts.status, row)
    .limit(EXPIRY_BATCH);
  const unreferenced = [botTurns, scoringWork].map((table) =>
    notExists(
      db
        .select({ one: sql`1` })
        .from(table)
        .where(eq(table.delivery_id, receipts.id)),
    ),
  );
  const duePage = page.as('due_page');
  const keys = db.select({ key: duePage.key }).from(duePage);
  const remove = db.delete(receipts).where(and(inArray(row, keys), ...unreferenced));
  return [prepareSql(env, page), prepareSql(env, remove)];
}

// Each full table gets another indexed batch. Stop touching quiet tables immediately.
export async function sweepExpired(env: Pick<Env, 'DB'>, now = Date.now(), passes = MAX_PASSES) {
  let work = Object.entries(expiryQueries(env, now));
  let receipts = receiptPage(env, now);
  for (let pass = 0; pass < passes; pass++) {
    const statements = work.map(([, query]) => query);
    const results = await env.DB.batch<ReceiptKey>([...statements, ...receipts]);
    const examined = results[work.length]?.results;
    receipts = examined?.length === EXPIRY_BATCH ? receiptPage(env, now, examined.at(-1)) : [];
    work = work.filter((_, index) => (results[index]?.meta.changes ?? 0) >= EXPIRY_BATCH);
    if (work.length === 0 && receipts.length === 0) {
      return;
    }
  }
  if (passes === MAX_PASSES) {
    const tables = work.map(([name]) => name);
    if (receipts.length) {
      tables.push('deliveries');
    }
    console.warn('Expiry sweep reached its limit', { tables });
  }
}
