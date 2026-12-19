import { insertWhen } from './orm/insert-when.js';
import { accountCleanup } from './account-cleanup.js';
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
import { hash } from '../core/crypto.js';
import {
  discordConfig,
  whatsappConfig,
  messengerFor,
  discordSender,
  whatsappSender,
} from '../core/messenger.js';
import { randomSecret } from '../core/passwords.js';
import type { Env, AuthRequest } from '../core/types.js';
import { database } from './orm/client.js';
import {
  accountEmails,
  browserSessions,
  authRequests as requests,
  emailChallenges,
  events,
  linkedAccounts as links,
  legacyMcpTokens,
  oauthCodes,
  oauthGrants,
  shortcutTokens,
  users,
} from './orm/schema.js';
import { PENDING_MS } from './sessions.js';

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
        ...(discord && env.DISCORD_ADMIN_USER_ID
          ? [await discordSender(discord.appId, env.DISCORD_ADMIN_USER_ID)]
          : []),
        ...(whatsapp?.previewPhones
          ? await Promise.all(
              whatsapp.previewPhones.map((phone) => whatsappSender(whatsapp.businessId, phone)),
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
              ? eq(
                  sql`lower(substr(${accountEmails.email},instr(${accountEmails.email},'@')+1))`,
                  previewDomain(env),
                )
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
    eq(requests.sender_id, sender),
    isNull(requests.user_id),
    eq(requests.provider, messengerFor(sender)),
    eq(requests.status, 'pending'),
    eq(requests.purpose, 'link'),
    gt(requests.pending_until, Date.now()),
  );
}
export async function recordLinkChoice(
  env: Env,
  link: AuthRequest,
  owner: string,
  sender: string,
  choice: LinkChoice,
) {
  await database(env)
    .update(requests)
    .set({
      proof: null,
      choice,
      merge_owner: owner,
    })
    .where(
      and(
        pendingLink(sender),
        eq(requests.request_hash, link.request_hash),
        sql`(${requests.merge_owner} IS NOT ${owner} OR ${requests.choice} IS NOT ${choice})`,
      ),
    )
    .run();
}

// Without INDEXED BY SQLite can choose the global status/expiry index and sort
// pending requests from every account. Limit the search to this sender first.
function mergeRequest(db: Db, owner: string, sender: string, proof?: string) {
  return db
    .select({ id: sql<string>`${requests.request_hash}` })
    .from(sql`${requests} INDEXED BY auth_requests_sender`)
    .where(
      and(
        pendingLink(sender),
        eq(requests.merge_owner, owner),
        proof ? eq(requests.proof, proof) : undefined,
      ),
    )
    .orderBy(desc(requests.created_at), desc(requests.request_hash))
    .limit(1);
}
export function pendingMerge(env: Env, owner: string, sender: string, proof?: string) {
  const db = database(env);
  return db
    .select()
    .from(requests)
    .where(eq(requests.request_hash, mergeRequest(db, owner, sender, proof)))
    .get();
}

export async function prepareMerge(env: Env, link: AuthRequest, sender: string, proof: string) {
  await database(env)
    .update(requests)
    .set({ proof })
    .where(
      and(
        pendingLink(sender),
        eq(requests.metadata, link.metadata),
        sql`${requests.merge_owner} IS ${link.merge_owner} AND ${requests.choice} IS ${link.choice} AND ${requests.proof} IS ${link.proof}`,
        eq(requests.request_hash, link.request_hash),
      ),
    )
    .run();
}

export function linkEmailMatches(db: Db, web: string) {
  const currentEmail = db
    .select({ email: accountEmails.email })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, web));
  return eq(
    sql`coalesce(${currentEmail}, '')`,
    sql`coalesce(json_extract(${requests.metadata},'$.targetEmail'), '')`,
  );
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
  const browser = alias(browserSessions, 'initiator');
  return and(
    pendingLink(sender),
    eq(requests.target_user_id, web),
    owns(db, owner, sender),
    eq(requests.merge_owner, owner),
    eq(requests.choice, choice),
    eq(requests.proof, proof),
    exists(
      db
        .select(one)
        .from(browser)
        .where(
          and(
            eq(browser.user_id, web),
            eq(browser.cookie_hash, requests.session_hash),
            gt(browser.expires_at, Date.now()),
          ),
        ),
    ),
    linkEmailMatches(db, web),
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
  const now = Date.now();
  const db = database(env);
  const request = await hash(`unlink:${token}`);
  const inserted = await db.run(
    insertWhen(
      requests,
      {
        request_hash: request,
        pending_until: now + PENDING_MS,
        expires_at: now + PENDING_MS,
        created_at: now,
        sender_id: sender,
        user_id: owner,
        purpose: `bot-${choice}`,
        provider: messengerFor(sender),
      },
      and(eq(users.id, owner), owns(db, owner, sender))!,
      users,
    ),
  );
  return inserted.meta.changes === 1 ? token : null;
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
    eq(requests.request_hash, proof),
    eq(requests.user_id, owner),
    eq(requests.sender_id, sender),
    eq(requests.provider, messengerFor(sender)),
    eq(requests.purpose, `bot-${action}`),
    eq(requests.status, 'pending'),
    gt(requests.pending_until, Date.now()),
    owns(db, owner, sender),
    action === 'detach' ? await otherLogin(env, db, owner, sender) : removable(db, owner, sender),
  )!;
}

export async function advanceRemoval(env: Env, owner: string, sender: string, proof: string) {
  const db = database(env);
  const token = randomSecret();
  const updated = await db
    .update(requests)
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
    ? eq(requests.request_hash, mergeRequest(db, owner, sender, proof))
    : and(
        eq(requests.user_id, owner),
        eq(requests.request_hash, proof),
        inArray(requests.purpose, ['bot-remove', 'bot-erase', 'bot-detach']),
      );
  const row = await db
    .update(requests)
    .set({ status: 'denied' })
    .where(
      and(
        guard,
        eq(requests.status, 'pending'),
        gt(requests.pending_until, Date.now()),
        eq(requests.sender_id, sender),
        eq(requests.provider, messengerFor(sender)),
      ),
    )
    .returning(one)
    .get();
  return Boolean(row);
}

async function botActionGuard(
  env: Env,
  db: Db,
  owner: string,
  sender: string,
  proof: string,
  action: 'detach' | 'erase' | { web: string; linkHash: string },
): Promise<SQL> {
  const channel = messengerFor(sender);
  if (typeof action === 'string') {
    return unlinkGuard(env, db, owner, sender, proof, action);
  }
  return and(
    eq(requests.request_hash, action.linkHash),
    mergeGuard(db, owner, sender, action.web, 'keepWeb', proof),
    ne(requests.target_user_id, owner),
    removable(db, owner, sender),
    notExists(
      db
        .select(one)
        .from(links)
        .where(and(eq(links.user_id, action.web), eq(links.provider, channel))),
    ),
  )!;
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
  const guard = await botActionGuard(env, db, owner, sender, proof, action);
  // This fresh, server-only marker fences every statement in the D1 batch.
  // Never rely on changes() across cleanup statements which can affect zero rows.
  const marker = await hash(randomSecret());
  const ticket = alias(requests, 'ticket');
  const claimed = exists(db.select(one).from(ticket).where(eq(ticket.claim_id, marker)));
  const cleanup =
    action === 'detach'
      ? []
      : [
          db.delete(emailChallenges).where(and(eq(emailChallenges.user_id, owner), claimed)),
          db.delete(oauthCodes).where(and(eq(oauthCodes.user_id, owner), claimed)),
          ...(await accountCleanup(db, owner, claimed)),
        ];
  const [result] = await db.batch([
    db.update(requests).set({ claim_id: marker }).where(guard).returning(one),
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
      .delete(requests)
      .where(
        and(
          claimed,
          sql`${requests.claim_id} IS NOT ${marker}`,
          or(
            and(
              eq(requests.user_id, owner),
              action === 'detach' ? eq(requests.provider, channel) : undefined,
            ),
            and(
              eq(requests.target_user_id, owner),
              action === 'detach' ? eq(requests.provider, channel) : undefined,
            ),
            and(isNull(requests.user_id), eq(requests.sender_id, sender)),
            action === 'detach' ? undefined : eq(requests.merge_owner, owner),
          ),
        ),
      ),
    db
      .delete(browserSessions)
      .where(
        and(
          claimed,
          eq(browserSessions.user_id, owner),
          action === 'detach' ? eq(browserSessions.auth_method, channel) : undefined,
        ),
      ),
    ...cleanup,
    ...(merge
      ? [
          db
            .update(requests)
            .set({ user_id: merge.web, status: 'approved', approved_at: Date.now() })
            .where(eq(requests.claim_id, marker)),
          db.insert(links).select((qb) =>
            qb
              .select({
                provider: sql<string>`${channel}`.as('provider'),
                provider_id: sql<string>`${sender}`.as('provider_id'),
                user_id: sql<string>`${merge.web}`.as('user_id'),
              })
              .from(requests)
              .where(eq(requests.claim_id, marker)),
          ),
          db
            .update(requests)
            .set({ claim_id: null, merge_owner: null, proof: null })
            .where(eq(requests.claim_id, marker)),
        ]
      : [db.delete(requests).where(eq(requests.claim_id, marker))]),
  ]);
  return result.length === 1;
}
