import { z } from 'zod';
import { hash } from '../auth/session.js';
import { fail, HttpError, readText } from '../http.js';
import { randomSecret } from '../passwords.js';
import { rateLimit } from '../rate-limit.js';
import { parse } from '../../shared/schemas.js';
import type { Env, RouteContext } from '../types.js';
import { accountExists, accountVerifiedForConnections } from '../auth/users.js';
const now = () => Math.floor(Date.now() / 1000);
const READ = 'calendar:read',
  WRITE = 'calendar:write';
const scopes = (value?: string) => [
  ...new Set((value || READ + ' ' + WRITE).split(/\s+/).filter(Boolean)),
];
const clientUri = (value: string) => {
  try {
    const u = new URL(value);
    return (
      !u.hash &&
      !u.username &&
      !u.password &&
      (u.protocol === 'https:' ||
        (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
    );
  } catch {
    return false;
  }
};
function error(message: string, status = 400): never {
  return fail(message, status);
}
async function authorization(env: Env, origin: string, input: Record<string, string>) {
  const client = await env.DB.prepare('SELECT * FROM oauth_clients WHERE id=?')
    .bind(input.client_id || '')
    .first<{ id: string; name: string; redirect_uris: string }>();
  if (
    !client ||
    !parse(z.array(z.string()), JSON.parse(client.redirect_uris)).includes(input.redirect_uri || '')
  )
    error('Unknown app or invalid return URL.');
  if (
    input.response_type !== 'code' ||
    input.code_challenge_method !== 'S256' ||
    !/^[\w-]{43}$/.test(input.code_challenge || '')
  )
    error('A secure authorization code flow with PKCE S256 is required.');
  const selected = scopes(input.scope);
  if (selected.some((s) => ![READ, WRITE].includes(s))) error('Unsupported permission.');
  const resource = origin + '/mcp';
  if (input.resource && input.resource !== resource) error('Invalid resource.');
  if (typeof input.state !== 'string' || input.state.length < 1 || input.state.length > 2000)
    error('OAuth state is required.');
  return { client, scope: selected.join(' '), resource };
}
export async function oauthAccess(request: Request, env: Env) {
  const token = request.headers.get('Authorization')?.match(/^Bearer (rat_[\w-]{43})$/)?.[1];
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT g.user_id,g.scope FROM oauth_tokens t JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=? AND t.kind='access' AND t.expires_at>? AND g.revoked=0",
  )
    .bind(await hash(token), now())
    .first<{ user_id: string; scope: string }>();
  return row &&
    (await accountExists(env, row.user_id)) &&
    (await accountVerifiedForConnections(env, row.user_id))
    ? row
    : null;
}
// Claim and issuance share one D1 transaction. changes() carries the claim's
// success through each conditional insert; losing requests cannot mint tokens.
async function issue(
  env: Env,
  grantId: string,
  claim: D1PreparedStatement,
  afterClaim: D1PreparedStatement[] = [],
) {
  const access = 'rat_' + randomSecret(),
    refresh = 'rrt_' + randomSecret();
  const results = await env.DB.batch([
    claim,
    ...afterClaim,
    env.DB.prepare(
      "INSERT INTO oauth_tokens(hash,grant_id,kind,expires_at) SELECT ?,?,'access',? WHERE changes()>0",
    ).bind(await hash(access), grantId, now() + 3600),
    env.DB.prepare(
      "INSERT INTO oauth_tokens(hash,grant_id,kind,expires_at) SELECT ?,?,'refresh',? WHERE changes()>0",
    ).bind(await hash(refresh), grantId, now() + 30 * 86400),
  ]);
  if (!results[0]?.results.length) return null;
  return { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh };
}
export async function oauthPublic(
  request: Request,
  env: Env,
  { json, body }: Pick<RouteContext, 'json' | 'body'>,
) {
  const url = new URL(request.url),
    origin = url.origin;
  if (url.pathname.startsWith('/.well-known/')) {
    if (request.method !== 'GET') return json({ error: 'invalid_request' }, 405);
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource'))
      return json({
        resource: origin + '/mcp',
        authorization_servers: [origin],
        scopes_supported: [READ, WRITE],
        bearer_methods_supported: ['header'],
        resource_documentation: origin + '/connect.html',
      });
    return json({
      issuer: origin,
      authorization_endpoint: origin + '/oauth/authorize',
      token_endpoint: origin + '/oauth/token',
      registration_endpoint: origin + '/oauth/register',
      revocation_endpoint: origin + '/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [READ, WRITE],
    });
  }
  if (request.headers.has('Origin') && request.headers.get('Origin') !== origin)
    return json({ error: 'invalid_request' }, 403);
  try {
    if (url.pathname === '/oauth/register' && request.method === 'POST') {
      await rateLimit(
        env,
        'oauth-register:' + (request.headers.get('CF-Connecting-IP') || 'local'),
        20,
        3600,
      );
      const input = parse(
        z.object({
          redirect_uris: z.array(z.string()).min(1).max(10),
          token_endpoint_auth_method: z.string().optional(),
          client_name: z.string().optional(),
        }),
        await body(request),
      );
      if (
        !Array.isArray(input.redirect_uris) ||
        !input.redirect_uris.length ||
        input.redirect_uris.length > 10 ||
        input.redirect_uris.some((u) => typeof u !== 'string' || u.length > 2000 || !clientUri(u))
      )
        error('Valid HTTPS return URLs are required.');
      if (input.token_endpoint_auth_method && input.token_endpoint_auth_method !== 'none')
        error('Public OAuth clients with PKCE are supported.');
      const id = randomSecret(),
        name =
          typeof input.client_name === 'string' ? input.client_name.slice(0, 100) : 'AI assistant';
      await env.DB.prepare(
        'INSERT INTO oauth_clients(id,name,redirect_uris,created_at) VALUES(?,?,?,?)',
      )
        .bind(id, name, JSON.stringify(input.redirect_uris), now())
        .run();
      return json(
        {
          client_id: id,
          client_name: name,
          client_id_issued_at: now(),
          redirect_uris: input.redirect_uris,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        201,
      );
    }
    if (url.pathname === '/oauth/authorize' && request.method === 'GET') {
      const input = Object.fromEntries(url.searchParams);
      await authorization(env, origin, input);
      const target = new URL('/', origin);
      target.searchParams.set('oauth', JSON.stringify(input));
      return new Response(null, {
        status: 302,
        headers: {
          Location: target.href,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    if (['/oauth/token', '/oauth/revoke'].includes(url.pathname) && request.method === 'POST') {
      await rateLimit(
        env,
        'oauth-token-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'),
        60,
        60,
      );
      const text = await readText(request, 20000);
      const input = Object.fromEntries(new URLSearchParams(text));
      if (url.pathname === '/oauth/revoke') {
        const token = await env.DB.prepare(
          'SELECT g.id,g.client_id FROM oauth_tokens t JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=?',
        )
          .bind(await hash(input.token || ''))
          .first<{ id: string; client_id: string }>();
        if (token && token.client_id === input.client_id)
          await env.DB.prepare('UPDATE oauth_grants SET revoked=1 WHERE id=?').bind(token.id).run();
        return json({});
      }
      if (input.resource && input.resource !== origin + '/mcp') error('Invalid resource.');
      if (input.grant_type === 'authorization_code') {
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(input.code_verifier || ''))
          error('Invalid authorization grant.');
        const code = await env.DB.prepare('SELECT * FROM oauth_codes WHERE hash=?')
          .bind(await hash(input.code || ''))
          .first<{
            hash: string;
            used: number;
            expires_at: number;
            client_id: string;
            redirect_uri: string;
            challenge: string;
            resource: string;
            user_id: string;
            scope: string;
          }>();
        const challenge = btoa(
          String.fromCharCode(
            ...new Uint8Array(
              await crypto.subtle.digest(
                'SHA-256',
                new TextEncoder().encode(input.code_verifier || ''),
              ),
            ),
          ),
        )
          .replaceAll('+', '-')
          .replaceAll('/', '_')
          .replaceAll('=', '');
        if (
          !code ||
          code.used ||
          code.expires_at <= now() ||
          code.client_id !== input.client_id ||
          code.redirect_uri !== input.redirect_uri ||
          code.challenge !== challenge ||
          code.resource !== origin + '/mcp'
        )
          error('Invalid authorization grant.');
        if (!(await accountVerifiedForConnections(env, code.user_id)))
          error('Verify your email before connecting an assistant.');
        const id = crypto.randomUUID();
        const tokens = await issue(
          env,
          id,
          env.DB.prepare(
            'UPDATE oauth_codes SET used=1 WHERE hash=? AND used=0 AND expires_at>? RETURNING user_id',
          ).bind(code.hash, now()),
          [
            env.DB.prepare(
              'INSERT INTO oauth_grants(id,user_id,client_id,scope,resource,created_at) SELECT ?,?,?,?,?,? WHERE changes()>0',
            ).bind(id, code.user_id, code.client_id, code.scope, code.resource, now()),
          ],
        );
        if (!tokens) error('Invalid authorization grant.');
        return json({ ...tokens, scope: code.scope });
      }
      if (input.grant_type === 'refresh_token') {
        const token = await env.DB.prepare(
          "SELECT t.*,g.client_id,g.scope,g.revoked,g.resource,g.user_id FROM oauth_tokens t JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=? AND t.kind='refresh'",
        )
          .bind(await hash(input.refresh_token || ''))
          .first<{
            hash: string;
            expires_at: number;
            client_id: string;
            revoked: number;
            resource: string;
            used: number;
            grant_id: string;
            user_id: string;
            scope: string;
          }>();
        if (
          !token ||
          token.expires_at <= now() ||
          token.client_id !== input.client_id ||
          token.revoked ||
          token.resource !== origin + '/mcp'
        )
          error('Invalid authorization grant.');
        if (!(await accountVerifiedForConnections(env, token.user_id)))
          error('Verify your email before connecting an assistant.');
        if (token.used) {
          await env.DB.prepare('UPDATE oauth_grants SET revoked=1 WHERE id=?')
            .bind(token.grant_id)
            .run();
          error('Refresh token replay detected.');
        }
        if (input.scope && scopes(input.scope).some((s) => !token.scope.split(' ').includes(s)))
          error('Permissions cannot be expanded.');
        const tokens = await issue(
          env,
          token.grant_id,
          env.DB.prepare(
            'UPDATE oauth_tokens SET used=1 WHERE hash=? AND used=0 AND expires_at>? AND EXISTS(SELECT 1 FROM oauth_grants WHERE id=grant_id AND revoked=0) RETURNING grant_id',
          ).bind(token.hash, now()),
        );
        if (!tokens) {
          await env.DB.prepare('UPDATE oauth_grants SET revoked=1 WHERE id=?')
            .bind(token.grant_id)
            .run();
          error('Refresh token replay detected.');
        }
        return json({ ...tokens, scope: token.scope });
      }
      error('Unsupported grant type.');
    }
    return json({ error: 'invalid_request' }, 404);
  } catch (failure) {
    if (!(failure instanceof HttpError)) {
      console.error('OAuth request failed', {
        kind: failure instanceof Error ? failure.name : 'Unknown',
      });
      return json({ error: 'server_error', error_description: 'Authorization failed.' }, 500);
    }
    return json(
      {
        error: ['Invalid authorization grant.', 'Refresh token replay detected.'].includes(
          failure.message,
        )
          ? 'invalid_grant'
          : 'invalid_request',
        error_description: failure.message,
      },
      failure.status,
    );
  }
}
export async function oauthAccount(
  request: Request,
  env: Env,
  userId: string,
  { url, json, body }: RouteContext,
) {
  if (url.pathname === '/api/oauth/consent') {
    if (!(await accountVerifiedForConnections(env, userId)))
      fail('Verify your email before connecting an assistant.', 403);
    const input =
      request.method === 'GET'
        ? Object.fromEntries(url.searchParams)
        : parse(z.record(z.string(), z.string()), await body(request));
    const info = await authorization(env, url.origin, input);
    if (request.method === 'GET')
      return json({
        name: info.client.name,
        returnHost: new URL(input.redirect_uri || '').host,
        scope: info.scope,
      });
    if (request.method !== 'POST') fail('Method not allowed.', 405);
    const redirect = new URL(input.redirect_uri || '');
    redirect.searchParams.delete('code');
    redirect.searchParams.delete('error');
    redirect.searchParams.set('state', input.state || '');
    if (input.decision === 'deny') {
      redirect.searchParams.set('error', 'access_denied');
      return json({ redirect: redirect.href });
    }
    if (input.decision !== 'approve') fail('Invalid decision.');
    const code = randomSecret();
    await env.DB.prepare(
      'INSERT INTO oauth_codes(hash,user_id,client_id,redirect_uri,challenge,scope,resource,expires_at) VALUES(?,?,?,?,?,?,?,?)',
    )
      .bind(
        await hash(code),
        userId,
        info.client.id,
        input.redirect_uri,
        input.code_challenge,
        info.scope,
        info.resource,
        now() + 300,
      )
      .run();
    redirect.searchParams.set('code', code);
    return json({ redirect: redirect.href });
  }
  if (url.pathname === '/api/oauth/connections' && request.method === 'GET')
    return json({
      connections: [
        ...(
          await env.DB.prepare(
            'SELECT g.id,c.name,g.scope,g.created_at FROM oauth_grants g JOIN oauth_clients c ON c.id=g.client_id WHERE g.user_id=? AND g.revoked=0 ORDER BY g.created_at DESC',
          )
            .bind(userId)
            .all()
        ).results,
        ...(
          await env.DB.prepare('SELECT id,name,created_at FROM mcp_tokens WHERE user_id=?')
            .bind(userId)
            .all()
        ).results,
      ],
    });
  const match = url.pathname.match(/^\/api\/oauth\/connections\/([\w-]+)$/);
  if (match && request.method === 'DELETE') {
    await env.DB.batch([
      env.DB.prepare('UPDATE oauth_grants SET revoked=1 WHERE id=? AND user_id=?').bind(
        match[1],
        userId,
      ),
      env.DB.prepare('DELETE FROM mcp_tokens WHERE id=? AND user_id=?').bind(match[1], userId),
    ]);
    return json({ ok: true });
  }
  fail('Route not found.', 404);
}
