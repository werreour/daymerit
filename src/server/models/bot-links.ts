import { previewConfigured, previewDomain } from '../core/preview.js';
import {
  and,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { timestamp } from '../core/clock.js';
import { hash } from '../core/crypto.js';
import { discordConfig, whatsappConfig, messengerFor } from '../core/messenger.js';
import { randomSecret } from '../core/passwords.js';
import type { Env, Session } from '../core/types.js';
import { database } from './orm/client.js';
import {
  accountEmails,
  botOperations,
  botThreads,
  botTurns,
  browserSessions as sessions,
  emailChallenges,
  events,
  linkedAccounts as links,
  legacyMcpTokens,
  mailJobs,
  oauthCodes,
  oauthGrants,
  shortcutTokens,
  users,
  userDailySummaries,
  userMonthlySummaries,
  userRevisions,
  userRubrics,
  userTargets,
} from './orm/schema.js';
import { PENDING_SECONDS } from './sessions.js';

type Db = ReturnType<typeof database>;
export type MergeChoice = 'keepWeb' | 'keepBot';
export type LinkChoice = MergeChoice | 'bothFull' | 'separate';
export type UnlinkChoice = 'detach' | 'remove' | 'erase';
const one = { one: sql`1` };
function owns(db: Db, owner: string, sender: string) {
  return exists(
    db
      .select(one)
      .from(links)
      .where(
        and(
          eq(links.user_id, owner),
          eq(links.provider, messengerFor(sender)),
          eq(links.provider_id, sender),
        ),
      ),
  );
}
function empty(db: Db, owner: string) {
  return notExists(db.select(one).from(events).where(eq(events.user_id, owner)));
}
async function otherLogin(env: Env, db: Db, owner: string, sender: string) {
  const discord = discordConfig(env);
  const whatsapp = whatsappConfig(env);
  const configured = [
    ...(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_USERNAME ? ['telegram'] : []),
    ...(discord ? ['discord'] : []),
    ...(whatsapp ? ['whatsapp'] : []),
  ].filter((channel) => channel !== messengerFor(sender));
  const preview = env.DEPLOY_ENV === 'preview';
  if (preview && !previewConfigured(env)) {
    return sql`0`;
  }
  // In preview a provider can stay linked after the permitted tester changes.
  // Be conservative for opaque WhatsApp identifiers we cannot match to a verified phone.
  const allowed = preview
    ? [
        env.TELEGRAM_ADMIN_USER_ID ?? '',
        ...(discord ? [`dc:${await hash(`${discord.appId}:${env.DISCORD_ADMIN_USER_ID}`)}`] : []),
        ...(whatsapp?.previewPhones
          ? await Promise.all(
              whatsapp.previewPhones.map(
                async (phone) => `wa:${await hash(`${whatsapp.businessId}:${phone}`)}`,
              ),
            )
          : []),
      ]
    : undefined;
  return or(
    exists(
      db
        .select(one)
        .from(accountEmails)
        .where(
          and(
            eq(accountEmails.user_id, owner),
            isNotNull(accountEmails.verified_at),
            preview
              ? eq(sql`lower(substr(email,instr(email,'@')+1))`, previewDomain(env))
              : undefined,
          ),
        ),
    ),
    exists(
      db
        .select(one)
        .from(links)
        .where(
          and(
            eq(links.user_id, owner),
            inArray(links.provider, configured),
            allowed ? inArray(links.provider_id, allowed) : undefined,
          ),
        ),
    ),
  )!;
}
// A conversation or an introduction alone does not populate a calendar.
// Never discard other identities, service accounts or independent access grants.
function removable(db: Db, owner: string, sender: string) {
  return and(
    owns(db, owner, sender),
    empty(db, owner),
    exists(
      db
        .select(one)
        .from(users)
        .where(and(eq(users.id, owner), eq(users.service, false))),
    ),
    notExists(db.select(one).from(accountEmails).where(eq(accountEmails.user_id, owner))),
    notExists(
      db
        .select(one)
        .from(links)
        .where(and(eq(links.user_id, owner), ne(links.provider, messengerFor(sender)))),
    ),
    notExists(db.select(one).from(shortcutTokens).where(eq(shortcutTokens.user_id, owner))),
    notExists(db.select(one).from(oauthGrants).where(eq(oauthGrants.user_id, owner))),
    notExists(db.select(one).from(legacyMcpTokens).where(eq(legacyMcpTokens.user_id, owner))),
  )!;
}
export async function botLinkState(env: Env, owner: string, sender: string, web?: string) {
  const db = database(env);
  return db
    .select({
      language: users.language,
      alternate: sql<number>`${await otherLogin(env, db, owner, sender)}`,
      removable: sql<number>`${removable(db, owner, sender)}`,
      empty: sql<number>`${empty(db, owner)}`,
      webEmpty: web ? sql<number>`${empty(db, web)}` : sql<number>`0`,
    })
    .from(users)
    .where(and(eq(users.id, owner), owns(db, owner, sender)))
    .get();
}

function pendingLink(sender: string) {
  return and(
    eq(sessions.telegram_user_id, sender),
    isNull(sessions.user_id),
    eq(sessions.auth_method, messengerFor(sender)),
    eq(sessions.status, 'pending'),
    eq(sessions.purpose, 'link'),
    gt(sessions.pending_until, timestamp()),
  );
}
export async function recordLinkChoice(
  env: Env,
  link: Session,
  owner: string,
  sender: string,
  choice: LinkChoice,
) {
  await database(env)
    .update(sessions)
    .set({
      metadata: sql`json_set(json_remove(metadata,'$.mergeProof'),'$.mergeOwner',${owner},'$.choice',${choice})`,
    })
    .where(
      and(
        pendingLink(sender),
        eq(sessions.request_hash, link.request_hash),
        sql`(json_extract(metadata,'$.mergeOwner') IS NOT ${owner} OR json_extract(metadata,'$.choice') IS NOT ${choice})`,
      ),
    )
    .run();
}

// Without INDEXED BY SQLite can choose the global status/expiry index and sort
// pending requests from every account. Limit the search to this sender first.
function mergeRequest(db: Db, owner: string, sender: string, proof?: string) {
  return db
    .select({ id: sql<string>`request_hash` })
    .from(sql`${sessions} INDEXED BY browser_sessions_telegram_pending`)
    .where(
      and(
        pendingLink(sender),
        sql`json_extract(metadata,'$.mergeOwner')=${owner}`,
        proof ? sql`json_extract(metadata,'$.mergeProof')=${proof}` : undefined,
      ),
    )
    .orderBy(desc(sessions.created_at), desc(sessions.request_hash))
    .limit(1);
}
export function pendingMerge(env: Env, owner: string, sender: string, proof?: string) {
  const db = database(env);
  return db
    .select()
    .from(sessions)
    .where(eq(sessions.request_hash, mergeRequest(db, owner, sender, proof)))
    .get();
}

export async function prepareMerge(env: Env, link: Session, sender: string, proof: string) {
  await database(env)
    .update(sessions)
    .set({ metadata: sql`json_set(metadata,'$.mergeProof',${proof})` })
    .where(
      and(
        pendingLink(sender),
        eq(sessions.metadata, link.metadata),
        eq(sessions.request_hash, link.request_hash),
      ),
    )
    .run();
}

// A confirmation is valid only for the direction shown, the same chat and the
// initiating web login. Recheck all three inside the atomic write.
export function mergeGuard(
  db: Db,
  owner: string,
  sender: string,
  web: string,
  choice: MergeChoice,
  proof: string,
) {
  const browser = alias(sessions, 'initiator');
  const currentEmail = db
    .select({ email: accountEmails.email })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, web));
  return and(
    pendingLink(sender),
    eq(sessions.target_user_id, web),
    owns(db, owner, sender),
    sql`json_extract(${sessions.metadata},'$.mergeOwner')=${owner}`,
    sql`json_extract(${sessions.metadata},'$.choice')=${choice}`,
    sql`json_extract(${sessions.metadata},'$.mergeProof')=${proof}`,
    exists(
      db
        .select(one)
        .from(browser)
        .where(
          and(
            eq(browser.user_id, web),
            eq(browser.status, 'approved'),
            eq(browser.cookie_hash, sql`json_extract(${sessions.metadata},'$.session')`),
            gt(browser.expires_at, timestamp()),
          ),
        ),
    ),
    eq(sql`coalesce(${currentEmail}, '')`, sql`json_extract(${sessions.metadata},'$.targetEmail')`),
    choice === 'keepBot'
      ? exists(
          db
            .select(one)
            .from(users)
            .where(and(eq(users.id, web), eq(users.service, false))),
        )
      : undefined,
  )!;
}

export async function startUnlink(env: Env, owner: string, sender: string, choice: UnlinkChoice) {
  const token = randomSecret();
  const now = timestamp();
  const db = database(env);
  const cookie = await hash(randomSecret());
  const request = await hash(`unlink:${token}`);
  const inserted = await db
    .insert(sessions)
    .select((qb) =>
      qb
        .select({
          cookie_hash: sql<string>`${cookie}`.as('cookie_hash'),
          request_hash: sql<string>`${request}`.as('request_hash'),
          status: sql<string>`'pending'`.as('status'),
          pending_until: sql<number>`${now + PENDING_SECONDS}`.as('pending_until'),
          expires_at: sql<number>`${now + PENDING_SECONDS}`.as('expires_at'),
          created_at: sql<number>`${now}`.as('created_at'),
          approved_at: sql<null>`null`.as('approved_at'),
          telegram_user_id: sql<string>`${sender}`.as('telegram_user_id'),
          metadata: sql<string>`'{}'`.as('metadata'),
          user_id: users.id,
          purpose: sql<string>`${`bot-${choice}`}`.as('purpose'),
          target_user_id: sql<null>`null`.as('target_user_id'),
          auth_method: sql<string>`${messengerFor(sender)}`.as('auth_method'),
        })
        .from(users)
        .where(and(eq(users.id, owner), owns(db, owner, sender))),
    )
    .returning(one)
    .get();
  return inserted ? token : null;
}
async function unlinkGuard(
  env: Env,
  db: Db,
  owner: string,
  sender: string,
  proof: string,
  action: UnlinkChoice,
) {
  return and(
    eq(sessions.request_hash, proof),
    eq(sessions.user_id, owner),
    eq(sessions.telegram_user_id, sender),
    eq(sessions.auth_method, messengerFor(sender)),
    eq(sessions.purpose, `bot-${action}`),
    eq(sessions.status, 'pending'),
    gt(sessions.pending_until, timestamp()),
    owns(db, owner, sender),
    action === 'detach' ? await otherLogin(env, db, owner, sender) : removable(db, owner, sender),
  )!;
}

export async function advanceRemoval(env: Env, owner: string, sender: string, proof: string) {
  const db = database(env);
  const token = randomSecret();
  const updated = await db
    .update(sessions)
    .set({ purpose: 'bot-erase', request_hash: await hash(`unlink:${token}`) })
    .where(await unlinkGuard(env, db, owner, sender, proof, 'remove'))
    .returning(one)
    .get();
  return updated ? token : null;
}

export async function cancelAction(
  env: Env,
  owner: string,
  sender: string,
  proof: string,
  merge = false,
) {
  const db = database(env);
  const guard = merge
    ? eq(sessions.request_hash, mergeRequest(db, owner, sender, proof))
    : and(
        eq(sessions.user_id, owner),
        eq(sessions.request_hash, proof),
        inArray(sessions.purpose, ['bot-remove', 'bot-erase', 'bot-detach']),
      );
  const row = await db
    .update(sessions)
    .set({ status: 'denied' })
    .where(
      and(
        guard,
        eq(sessions.status, 'pending'),
        gt(sessions.pending_until, timestamp()),
        eq(sessions.telegram_user_id, sender),
        eq(sessions.auth_method, messengerFor(sender)),
      ),
    )
    .returning(one)
    .get();
  return Boolean(row);
}

function clearEmptyCalendar(db: Db, owner: string, claimed: SQL) {
  return [
    db.delete(mailJobs).where(and(eq(mailJobs.user_id, owner), claimed)),
    db.delete(emailChallenges).where(and(eq(emailChallenges.user_id, owner), claimed)),
    db.delete(oauthCodes).where(and(eq(oauthCodes.user_id, owner), claimed)),
    db.delete(userDailySummaries).where(and(eq(userDailySummaries.user_id, owner), claimed)),
    db.delete(userMonthlySummaries).where(and(eq(userMonthlySummaries.user_id, owner), claimed)),
    db.delete(userRubrics).where(and(eq(userRubrics.user_id, owner), claimed)),
    db.delete(userRevisions).where(and(eq(userRevisions.user_id, owner), claimed)),
    db.delete(userTargets).where(and(eq(userTargets.user_id, owner), claimed)),
    db.delete(botOperations).where(and(sql`json_extract(arguments,'$.userId')=${owner}`, claimed)),
    db.delete(botTurns).where(and(eq(botTurns.user_id, owner), claimed)),
    db.delete(botThreads).where(and(eq(botThreads.user_id, owner), claimed)),
    db.delete(users).where(and(eq(users.id, owner), claimed)),
  ] as const;
}

export async function finishBotAction(
  env: Env,
  owner: string,
  sender: string,
  proof: string,
  action: 'detach' | 'erase' | { web: string; linkHash: string },
) {
  const db = database(env);
  const channel = messengerFor(sender);
  const merge = typeof action === 'object' ? action : null;
  const guard =
    typeof action === 'string'
      ? await unlinkGuard(env, db, owner, sender, proof, action)
      : and(
          eq(sessions.request_hash, action.linkHash),
          mergeGuard(db, owner, sender, action.web, 'keepWeb', proof),
          ne(sessions.target_user_id, owner),
          removable(db, owner, sender),
          notExists(
            db
              .select(one)
              .from(links)
              .where(and(eq(links.user_id, action.web), eq(links.provider, channel))),
          ),
        );
  // This fresh, server-only marker fences every statement in the D1 batch.
  // Never rely on changes() across cleanup statements which can affect zero rows.
  const marker = await hash(randomSecret());
  const ticket = alias(sessions, 'ticket');
  const claimed = exists(db.select(one).from(ticket).where(eq(ticket.cookie_hash, marker)));
  const cleanup = action === 'detach' ? [] : clearEmptyCalendar(db, owner, claimed);
  const [result] = await db.batch([
    db.update(sessions).set({ cookie_hash: marker }).where(guard).returning(one),
    db
      .delete(links)
      .where(
        and(
          eq(links.user_id, owner),
          eq(links.provider, channel),
          eq(links.provider_id, sender),
          claimed,
        ),
      ),
    db
      .delete(sessions)
      .where(
        and(
          claimed,
          ne(sessions.cookie_hash, marker),
          or(
            and(
              eq(sessions.user_id, owner),
              action === 'detach' ? eq(sessions.auth_method, channel) : undefined,
            ),
            and(
              eq(sessions.target_user_id, owner),
              action === 'detach' ? eq(sessions.auth_method, channel) : undefined,
            ),
            and(isNull(sessions.user_id), eq(sessions.telegram_user_id, sender)),
          ),
        ),
      ),
    ...cleanup,
    ...(merge
      ? [
          db
            .update(sessions)
            .set({ user_id: merge.web, status: 'approved', approved_at: timestamp() })
            .where(eq(sessions.cookie_hash, marker)),
          db.insert(links).select((qb) =>
            qb
              .select({
                provider: sql<string>`${channel}`.as('provider'),
                provider_id: sql<string>`${sender}`.as('provider_id'),
                user_id: sql<string>`${merge.web}`.as('user_id'),
              })
              .from(sessions)
              .where(eq(sessions.cookie_hash, marker)),
          ),
        ]
      : [db.delete(sessions).where(eq(sessions.cookie_hash, marker))]),
  ]);
  return result.length === 1;
}
