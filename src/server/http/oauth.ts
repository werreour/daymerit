import { z } from 'zod';
import {
  connectionsQuerySchema,
  decodeConnectionCursor,
  type ConnectionCursorKey,
} from '../../shared/connections-api.js';
import { fail } from '../../shared/errors.js';
import { sliceSafe } from '../../shared/text.js';
import { parse } from '../../shared/schemas.js';
import { timestamp } from '../core/clock.js';
import { hash } from '../core/crypto.js';
import { randomSecret } from '../core/passwords.js';
import type { Env } from '../core/types.js';
import { accountExists, accountVerifiedForConnections } from '../models/users.js';
import { json, readBody, readText } from './responses.js';
import {
  AUTH_CODE_SECONDS,
  exchangeCodeForTokens,
  findAuthorizationCode,
  findRefreshToken,
  findTokenGrantByHash,
  insertAuthorizationCode,
  insertOAuthClient,
  listAccountConnections,
  revokeAccountConnection,
  revokeGrant,
  rotateRefreshTokens,
} from '../models/oauth.js';
import {
  clientRegistrationSchema,
  isValidClientUri,
  OAUTH_READ_SCOPE,
  OAUTH_WRITE_SCOPE,
  oauthFail,
  parseScopes,
  pkceS256Challenge,
  validateAuthorization,
} from '../use-cases/oauth/validation.js';

export function protectedResourceMetadata(request: Request): Response {
  const origin = new URL(request.url).origin;
  return json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [OAUTH_READ_SCOPE, OAUTH_WRITE_SCOPE],
    bearer_methods_supported: ['header'],
    resource_documentation: `${origin}/connect.html`,
  });
}

export function authorizationServerMetadata(request: Request): Response {
  const origin = new URL(request.url).origin;
  return json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [OAUTH_READ_SCOPE, OAUTH_WRITE_SCOPE],
  });
}

export async function registerClient(request: Request, env: Env): Promise<Response> {
  const input = parse(clientRegistrationSchema, await readBody(request));
  if (input.redirect_uris.some((uri) => uri.length > 2000 || !isValidClientUri(uri))) {
    oauthFail('invalid_request', 'Valid HTTPS return URLs are required.');
  }
  if (input.token_endpoint_auth_method && input.token_endpoint_auth_method !== 'none') {
    oauthFail('invalid_request', 'Public OAuth clients with PKCE are supported.');
  }
  const id = randomSecret();
  const trimmedName = typeof input.client_name === 'string' ? input.client_name.trim() : '';
  const name = trimmedName ? sliceSafe(trimmedName, 100) : 'AI assistant';
  const createdAt = timestamp();
  await insertOAuthClient(env, { id, name, redirectUris: input.redirect_uris, createdAt });
  return json(
    {
      client_id: id,
      client_name: name,
      client_id_issued_at: createdAt,
      redirect_uris: input.redirect_uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    201,
  );
}

export async function authorizeRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const keys = [
    'client_id',
    'redirect_uri',
    'response_type',
    'code_challenge',
    'code_challenge_method',
    'scope',
    'resource',
    'state',
  ];
  const input = Object.fromEntries(
    keys.flatMap((key) => {
      const value = url.searchParams.get(key);
      return value === null ? [] : [[key, value]];
    }),
  );
  await validateAuthorization(env, url.origin, input);
  const target = new URL('/', url.origin);
  target.searchParams.set('oauth', JSON.stringify(input));
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.href,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function readFormInput(request: Request): Promise<Record<string, string>> {
  const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/x-www-form-urlencoded') {
    oauthFail('invalid_request', 'Form data required.', 415);
  }
  const bodyText = await readText(request, 20000);
  return Object.fromEntries(new URLSearchParams(bodyText));
}

export async function revokeToken(request: Request, env: Env): Promise<Response> {
  const input = await readFormInput(request);
  const tokenHash = await hash(input.token || '');
  const token = await findTokenGrantByHash(env, tokenHash);
  if (token && (!input.client_id || token.client_id === input.client_id)) {
    await revokeGrant(env, token.id);
  }
  return json({});
}

async function exchangeAuthorizationCode(
  env: Env,
  origin: string,
  input: Record<string, string>,
): Promise<Response> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(input.code_verifier || '')) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  const now = timestamp();
  const codeHash = await hash(input.code || '');
  const code = await findAuthorizationCode(env, codeHash);
  const challenge = await pkceS256Challenge(input.code_verifier || '');
  if (
    !code ||
    code.used ||
    code.expires_at <= now ||
    code.client_id !== input.client_id ||
    code.redirect_uri !== input.redirect_uri ||
    code.challenge !== challenge ||
    code.resource !== `${origin}/mcp`
  ) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  const exists = await accountExists(env, code.user_id);
  if (!exists) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  const verified = await accountVerifiedForConnections(env, code.user_id);
  if (!verified) {
    oauthFail('invalid_request', 'Verify your email before connecting an assistant.');
  }
  const tokens = await exchangeCodeForTokens(env, code, now);
  if (!tokens) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  return json({ ...tokens, scope: code.scope });
}

async function exchangeRefreshToken(
  env: Env,
  origin: string,
  input: Record<string, string>,
): Promise<Response> {
  const now = timestamp();
  const tokenHash = await hash(input.refresh_token || '');
  const token = await findRefreshToken(env, tokenHash);
  if (
    !token ||
    token.expires_at <= now ||
    token.client_id !== input.client_id ||
    token.revoked ||
    token.resource !== `${origin}/mcp`
  ) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  const exists = await accountExists(env, token.user_id);
  if (!exists) {
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  const verified = await accountVerifiedForConnections(env, token.user_id);
  if (!verified) {
    oauthFail('invalid_request', 'Verify your email before connecting an assistant.');
  }
  if (token.used) {
    await revokeGrant(env, token.grant_id);
    oauthFail('invalid_grant', 'Refresh token replay detected.');
  }
  const requestedScopes = input.scope?.trim() ? parseScopes(input.scope) : null;
  const grantedScopes = token.scope.split(' ');
  if (
    requestedScopes &&
    (requestedScopes.length !== grantedScopes.length ||
      requestedScopes.some((scope) => !grantedScopes.includes(scope)))
  ) {
    // Grant scope is immutable. A scope change requires new consent rather than
    // silently issuing broader tokens than the caller requested.
    oauthFail('invalid_scope', 'Changing permissions requires a new authorization.');
  }
  const tokens = await rotateRefreshTokens(env, token, now);
  if (!tokens) {
    const current = await findRefreshToken(env, tokenHash);
    if (current?.used) {
      await revokeGrant(env, token.grant_id);
      oauthFail('invalid_grant', 'Refresh token replay detected.');
    }
    oauthFail('invalid_grant', 'Invalid authorization grant.');
  }
  return json({ ...tokens, scope: token.scope });
}

export async function issueToken(request: Request, env: Env): Promise<Response> {
  const origin = new URL(request.url).origin;
  const input = await readFormInput(request);
  if (input.resource && input.resource !== `${origin}/mcp`) {
    oauthFail('invalid_request', 'Invalid resource.');
  }
  if (input.grant_type === 'authorization_code') {
    return exchangeAuthorizationCode(env, origin, input);
  }
  if (input.grant_type === 'refresh_token') {
    return exchangeRefreshToken(env, origin, input);
  }
  oauthFail('unsupported_grant_type', 'Unsupported grant type.');
}

async function requireVerifiedForConnections(env: Env, userId: string): Promise<void> {
  const verified = await accountVerifiedForConnections(env, userId);
  if (!verified) {
    fail('Verify your email before connecting an assistant.', 403);
  }
}

export async function readConsent(request: Request, env: Env, userId: string): Promise<Response> {
  await requireVerifiedForConnections(env, userId);
  const url = new URL(request.url);
  const input = Object.fromEntries(url.searchParams);
  const info = await validateAuthorization(env, url.origin, input);
  return json({
    name: info.client.name,
    returnHost: new URL(input.redirect_uri || '').host,
    scope: info.scope,
  });
}

export async function submitConsent(request: Request, env: Env, userId: string): Promise<Response> {
  await requireVerifiedForConnections(env, userId);
  const url = new URL(request.url);
  const input = parse(z.record(z.string(), z.string()), await readBody(request));
  const info = await validateAuthorization(env, url.origin, input);
  const redirect = new URL(input.redirect_uri || '');
  redirect.searchParams.delete('code');
  redirect.searchParams.delete('error');
  redirect.searchParams.set('state', input.state || '');
  if (input.decision === 'deny') {
    redirect.searchParams.set('error', 'access_denied');
    return json({ redirect: redirect.href });
  }
  if (input.decision !== 'approve') {
    fail('Invalid decision.');
  }
  const code = randomSecret();
  await insertAuthorizationCode(env, {
    hash: await hash(code),
    userId,
    clientId: info.client.id,
    redirectUri: input.redirect_uri || '',
    challenge: input.code_challenge || '',
    scope: info.scope,
    resource: info.resource,
    expiresAt: timestamp() + AUTH_CODE_SECONDS,
  });
  redirect.searchParams.set('code', code);
  return json({ redirect: redirect.href });
}

function parseConnectionLimit(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    fail('Invalid limit.');
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    fail('Invalid limit.');
  }
  return parsed;
}

function parseConnectionsQuery(url: URL): {
  limit: number;
  cursor?: ConnectionCursorKey | undefined;
} {
  if (url.searchParams.has('offset')) {
    fail('Invalid query parameter: offset is not supported.');
  }
  const raw: Record<string, unknown> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key in raw) {
      fail(`Duplicate query parameter: ${key}.`);
    }
    raw[key] = key === 'limit' ? parseConnectionLimit(value) : value;
  }
  const query = parse(connectionsQuerySchema, raw);
  const cursor = query.cursor ? decodeConnectionCursor(query.cursor) : null;
  if (query.cursor && !cursor) {
    fail('Invalid cursor.');
  }
  return { limit: query.limit, cursor: cursor ?? undefined };
}

export async function listConnections(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const query = parseConnectionsQuery(new URL(request.url));
  const page = await listAccountConnections(env, userId, query);
  return json(page);
}

export async function deleteConnection(
  env: Env,
  userId: string,
  connectionId: string,
): Promise<Response> {
  if (!/^[\w-]+$/.test(connectionId)) {
    fail('Route not found.', 404);
  }
  await revokeAccountConnection(env, connectionId, userId);
  return json({ ok: true });
}
