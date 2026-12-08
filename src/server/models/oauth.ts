import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import {
  CONNECTIONS_PAGE_DEFAULT_LIMIT,
  encodeConnectionCursor,
  type ConnectionCursorKey,
  type ConnectionsPage,
} from '../../shared/connections-api.js';
import { hash } from '../core/crypto.js';
import { database, prepareSql } from './orm/client.js';
import {
  accountEmails,
  oauthClients,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  users,
} from './orm/schema.js';
import { randomSecret } from '../core/passwords.js';
import type { Env } from '../core/types.js';

export const ACCESS_TOKEN_SECONDS = 3600;
export const REFRESH_TOKEN_SECONDS = 30 * 86400;
export const AUTH_CODE_SECONDS = 300;
export const OAUTH_CLEANUP_BATCH = 100;
export const OAUTH_CLEANUP_PROBABILITY = 0.1;

type CleanupSampler = () => boolean;

const defaultCleanupSampler: CleanupSampler = () => Math.random() < OAUTH_CLEANUP_PROBABILITY;
let cleanupSampler: CleanupSampler = defaultCleanupSampler;

export function setOAuthCleanupSamplerForTest(sampler: CleanupSampler | null): void {
  cleanupSampler = sampler ?? defaultCleanupSampler;
}

export type OAuthClientRow = Pick<
  typeof oauthClients.$inferSelect,
  'id' | 'name' | 'redirect_uris'
>;
export type OAuthAccessRow = Pick<typeof oauthGrants.$inferSelect, 'user_id' | 'scope'>;
export type OAuthCodeRow = typeof oauthCodes.$inferSelect;
export type OAuthRefreshTokenRow = Pick<
  typeof oauthTokens.$inferSelect,
  'hash' | 'expires_at' | 'used' | 'grant_id'
> &
  Pick<typeof oauthGrants.$inferSelect, 'client_id' | 'revoked' | 'resource' | 'user_id' | 'scope'>;

export interface OAuthTokenPair {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
}

function insertTokenIfClaimed(
  env: Env,
  tokenHash: string,
  grantId: string,
  kind: 'access' | 'refresh',
  expiresAt: number,
): D1PreparedStatement {
  return prepareSql(
    env,
    sql`
      INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at)
      SELECT ${tokenHash}, ${grantId}, ${kind}, ${expiresAt}
      WHERE changes() > 0
    `,
  );
}

export async function findOAuthClient(env: Env, clientId: string): Promise<OAuthClientRow | null> {
  const client = await database(env)
    .select({
      id: oauthClients.id,
      name: oauthClients.name,
      redirect_uris: oauthClients.redirect_uris,
    })
    .from(oauthClients)
    .where(eq(oauthClients.id, clientId))
    .get();
  return client ?? null;
}

export async function insertOAuthClient(
  env: Env,
  record: { id: string; name: string; redirectUris: string[]; createdAt: number },
): Promise<void> {
  await database(env)
    .insert(oauthClients)
    .values({
      id: record.id,
      name: record.name,
      redirect_uris: JSON.stringify(record.redirectUris),
      created_at: record.createdAt,
    })
    .run();
}

export async function findAccessTokenGrant(
  env: Env,
  tokenHash: string,
  now: number,
  resource: string,
): Promise<OAuthAccessRow | null> {
  const grant = await database(env)
    .select({ user_id: oauthGrants.user_id, scope: oauthGrants.scope })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grant_id))
    .innerJoin(users, eq(users.id, oauthGrants.user_id))
    .leftJoin(accountEmails, eq(accountEmails.user_id, oauthGrants.user_id))
    .where(
      and(
        eq(oauthTokens.hash, tokenHash),
        eq(oauthTokens.kind, 'access'),
        gt(oauthTokens.expires_at, now),
        eq(oauthGrants.revoked, 0),
        eq(oauthGrants.resource, resource),
        or(isNull(accountEmails.user_id), isNotNull(accountEmails.verified_at)),
      ),
    )
    .get();
  return grant ?? null;
}

export async function findTokenGrantByHash(
  env: Env,
  tokenHash: string,
): Promise<{ id: string; client_id: string } | null> {
  const grant = await database(env)
    .select({ id: oauthGrants.id, client_id: oauthGrants.client_id })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grant_id))
    .where(eq(oauthTokens.hash, tokenHash))
    .get();
  return grant ?? null;
}

export async function revokeGrant(env: Env, grantId: string): Promise<void> {
  await database(env)
    .update(oauthGrants)
    .set({ revoked: 1 })
    .where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.revoked, 0)))
    .run();
}

export async function findAuthorizationCode(
  env: Env,
  codeHash: string,
): Promise<OAuthCodeRow | null> {
  const code = await database(env)
    .select()
    .from(oauthCodes)
    .where(eq(oauthCodes.hash, codeHash))
    .get();
  return code ?? null;
}

export async function insertAuthorizationCode(
  env: Env,
  record: {
    hash: string;
    userId: string;
    clientId: string;
    redirectUri: string;
    challenge: string;
    scope: string;
    resource: string;
    expiresAt: number;
  },
): Promise<void> {
  await database(env)
    .insert(oauthCodes)
    .values({
      hash: record.hash,
      user_id: record.userId,
      client_id: record.clientId,
      redirect_uri: record.redirectUri,
      challenge: record.challenge,
      scope: record.scope,
      resource: record.resource,
      expires_at: record.expiresAt,
    })
    .run();
}

export async function findRefreshToken(
  env: Env,
  tokenHash: string,
): Promise<OAuthRefreshTokenRow | null> {
  const token = await database(env)
    .select({
      hash: oauthTokens.hash,
      expires_at: oauthTokens.expires_at,
      used: oauthTokens.used,
      grant_id: oauthTokens.grant_id,
      client_id: oauthGrants.client_id,
      scope: oauthGrants.scope,
      revoked: oauthGrants.revoked,
      resource: oauthGrants.resource,
      user_id: oauthGrants.user_id,
    })
    .from(oauthTokens)
    .innerJoin(oauthGrants, eq(oauthGrants.id, oauthTokens.grant_id))
    .where(and(eq(oauthTokens.hash, tokenHash), eq(oauthTokens.kind, 'refresh')))
    .get();
  return token ?? null;
}

// Synchronous builders using covering expiry indexes + rowid deletes.
export function buildPruneExpiredOAuthQueries(db: ReturnType<typeof database>, now: number) {
  const expiredTokens = db
    .select({ rowid: sql`rowid` })
    .from(oauthTokens)
    .where(lte(oauthTokens.expires_at, now))
    .orderBy(asc(oauthTokens.expires_at))
    .limit(OAUTH_CLEANUP_BATCH);
  const expiredCodes = db
    .select({ rowid: sql`rowid` })
    .from(oauthCodes)
    .where(lte(oauthCodes.expires_at, now))
    .orderBy(asc(oauthCodes.expires_at))
    .limit(OAUTH_CLEANUP_BATCH);
  return [
    db.delete(oauthTokens).where(inArray(sql`rowid`, expiredTokens)),
    db.delete(oauthCodes).where(inArray(sql`rowid`, expiredCodes)),
  ] as const;
}

async function tryPruneExpiredOAuthRecords(env: Env, now: number): Promise<void> {
  if (!cleanupSampler()) {
    return;
  }
  try {
    const db = database(env);
    await db.batch([...buildPruneExpiredOAuthQueries(db, now)]);
  } catch {
    // Claim and token minting already committed; cleanup failure must not strand the client.
    console.error('Expired OAuth cleanup failed');
  }
}

// Claim and issuance share one D1 transaction. changes() carries the claim's
// success through each conditional insert; losing requests cannot mint tokens.
async function issueTokenPair(
  env: Env,
  grantId: string,
  now: number,
  claim: D1PreparedStatement,
  afterClaim: D1PreparedStatement[] = [],
): Promise<OAuthTokenPair | null> {
  const access = `rat_${randomSecret()}`;
  const refresh = `rrt_${randomSecret()}`;
  const accessHash = await hash(access);
  const refreshHash = await hash(refresh);
  const results = await env.DB.batch([
    claim,
    ...afterClaim,
    insertTokenIfClaimed(env, accessHash, grantId, 'access', now + ACCESS_TOKEN_SECONDS),
    insertTokenIfClaimed(env, refreshHash, grantId, 'refresh', now + REFRESH_TOKEN_SECONDS),
  ]);
  if (!results[0]?.results.length) {
    return null;
  }
  await tryPruneExpiredOAuthRecords(env, now);
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_SECONDS,
    refresh_token: refresh,
  };
}

export async function exchangeCodeForTokens(
  env: Env,
  code: OAuthCodeRow,
  now: number,
): Promise<OAuthTokenPair | null> {
  const db = database(env);
  const grantId = crypto.randomUUID();
  const claim = prepareSql(
    env,
    db
      .update(oauthCodes)
      .set({ used: 1 })
      .where(
        and(
          eq(oauthCodes.hash, code.hash),
          eq(oauthCodes.used, 0),
          gt(oauthCodes.expires_at, now),
          exists(
            db
              .select({ one: sql`1` })
              .from(users)
              .where(eq(users.id, oauthCodes.user_id)),
          ),
        ),
      )
      .returning({ user_id: oauthCodes.user_id }),
  );
  const createGrant = prepareSql(
    env,
    sql`
      INSERT INTO oauth_grants (id, user_id, client_id, scope, resource, created_at)
      SELECT ${grantId}, ${code.user_id}, ${code.client_id}, ${code.scope}, ${code.resource}, ${now}
      WHERE changes() > 0
    `,
  );
  return issueTokenPair(env, grantId, now, claim, [createGrant]);
}

export async function rotateRefreshTokens(
  env: Env,
  token: OAuthRefreshTokenRow,
  now: number,
): Promise<OAuthTokenPair | null> {
  const db = database(env);
  const claim = prepareSql(
    env,
    db
      .update(oauthTokens)
      .set({ used: 1 })
      .where(
        and(
          eq(oauthTokens.hash, token.hash),
          eq(oauthTokens.used, 0),
          gt(oauthTokens.expires_at, now),
          exists(
            db
              .select({ one: sql`1` })
              .from(oauthGrants)
              .innerJoin(users, eq(users.id, oauthGrants.user_id))
              .where(and(eq(oauthGrants.id, oauthTokens.grant_id), eq(oauthGrants.revoked, 0))),
          ),
        ),
      )
      .returning({ grant_id: oauthTokens.grant_id }),
  );
  return issueTokenPair(env, token.grant_id, now, claim);
}

export async function listAccountConnections(
  env: Env,
  userId: string,
  options: { limit?: number | undefined; cursor?: ConnectionCursorKey | undefined } = {},
): Promise<ConnectionsPage> {
  const limit = options.limit ?? CONNECTIONS_PAGE_DEFAULT_LIMIT;
  const filters = [eq(oauthGrants.user_id, userId), eq(oauthGrants.revoked, 0)];
  if (options.cursor) {
    filters.push(
      sql`(${oauthGrants.created_at}, ${oauthGrants.id}) < (${options.cursor.created_at}, ${options.cursor.id})`,
    );
  }
  const rows = await database(env)
    .select({
      id: oauthGrants.id,
      name: oauthClients.name,
      scope: oauthGrants.scope,
      created_at: oauthGrants.created_at,
    })
    .from(oauthGrants)
    .innerJoin(oauthClients, eq(oauthClients.id, oauthGrants.client_id))
    .where(and(...filters))
    .orderBy(desc(oauthGrants.created_at), desc(oauthGrants.id))
    .limit(limit + 1)
    .all();
  const connections = rows.slice(0, limit);
  const last = connections.at(-1);
  return {
    connections,
    nextCursor: rows.length > limit && last ? encodeConnectionCursor(last) : null,
  };
}

export async function revokeAccountConnection(
  env: Env,
  connectionId: string,
  userId: string,
): Promise<void> {
  await database(env)
    .update(oauthGrants)
    .set({ revoked: 1 })
    .where(
      and(
        eq(oauthGrants.id, connectionId),
        eq(oauthGrants.user_id, userId),
        eq(oauthGrants.revoked, 0),
      ),
    )
    .run();
}
