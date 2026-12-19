import { z } from 'zod';
import type { ApplicationCode } from '../../../shared/api-errors.js';
import { HttpError } from '../../../shared/errors.js';
import { parse } from '../../../shared/schemas.js';
import type { Env } from '../../core/types.js';
import { findOAuthClient, type OAuthClientRow } from '../../models/oauth.js';

export const OAUTH_READ_SCOPE = 'calendar:read';
export const OAUTH_WRITE_SCOPE = 'calendar:write';

const ALLOWED_SCOPES = [OAUTH_READ_SCOPE, OAUTH_WRITE_SCOPE];
const LOCAL_HTTP_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export type OAuthErrorCode =
  'unsupported_grant_type' | 'invalid_request' | 'invalid_grant' | 'invalid_scope' | 'server_error';

export class OAuthError extends HttpError {
  constructor(
    public readonly code: OAuthErrorCode,
    message: string,
    status = 400,
    applicationCode: ApplicationCode = 'CONNECTION_INVALID',
  ) {
    super(message, status, undefined, applicationCode);
    this.name = 'OAuthError';
  }
}

export function oauthFail(code: OAuthErrorCode, message: string, status = 400): never {
  throw new OAuthError(code, message, status);
}

export const clientRegistrationSchema = z.object({
  redirect_uris: z.array(z.string()).min(1).max(10),
  token_endpoint_auth_method: z.string().optional(),
  client_name: z.string().optional(),
});

export function parseScopes(value?: string): string[] {
  const raw = value?.trim() || `${OAUTH_READ_SCOPE} ${OAUTH_WRITE_SCOPE}`;
  return [...new Set(raw.split(/\s+/).filter(Boolean))];
}

export function isValidClientUri(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.hash || parsed.username || parsed.password) {
      return false;
    }
    if (parsed.protocol === 'https:') {
      return true;
    }
    return parsed.protocol === 'http:' && LOCAL_HTTP_HOSTS.includes(parsed.hostname);
  } catch {
    return false;
  }
}

export async function pkceS256Challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export interface ValidatedAuthorization {
  client: OAuthClientRow;
  scope: string;
  resource: string;
}

export async function validateAuthorization(
  env: Env,
  origin: string,
  input: Record<string, string>,
): Promise<ValidatedAuthorization> {
  const client = await findOAuthClient(env, input.client_id || '');
  const allowedUris = client ? parse(z.array(z.string()), JSON.parse(client.redirect_uris)) : [];
  if (!client || !allowedUris.includes(input.redirect_uri || '')) {
    throw new OAuthError(
      'invalid_request',
      'Unknown app or invalid return URL.',
      400,
      'OAUTH_CLIENT_INVALID',
    );
  }
  if (
    input.response_type !== 'code' ||
    input.code_challenge_method !== 'S256' ||
    !/^[\w-]{43}$/.test(input.code_challenge || '')
  ) {
    oauthFail('invalid_request', 'A secure authorization code flow with PKCE S256 is required.');
  }
  const selected = parseScopes(input.scope);
  if (selected.length === 0 || selected.some((scope) => !ALLOWED_SCOPES.includes(scope))) {
    throw new OAuthError('invalid_request', 'Unsupported permission.', 400, 'OAUTH_SCOPE_INVALID');
  }
  const resource = `${origin}/mcp`;
  if (input.resource && input.resource !== resource) {
    oauthFail('invalid_request', 'Invalid resource.');
  }
  if (typeof input.state !== 'string' || input.state.length < 1 || input.state.length > 2000) {
    oauthFail('invalid_request', 'OAuth state is required.');
  }
  return { client, scope: selected.join(' '), resource };
}
