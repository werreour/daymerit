import { z } from 'zod';
import { discordId } from '../../../shared/discord-auth.js';
import { providerRequest, discardBody, readJson } from '../http.js';

export class DiscordAuthorizationError extends Error {
  constructor() {
    super('Discord authorization failed.');
  }
}

const tokenSchema = z.object({
  access_token: z.string().regex(/^[\w.-]{1,2048}$/),
  token_type: z.literal('Bearer'),
});
const profileSchema = z.object({ id: discordId });

export function discordAuthorizationUrl(
  app: string,
  state: string,
  redirect: string,
  challenge: string,
) {
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: app,
    response_type: 'code',
    scope: 'identify applications.commands',
    integration_type: '1',
    prompt: 'consent',
    redirect_uri: redirect,
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  }).toString();
  return url.href;
}

export async function discordIdentity(
  app: string,
  code: string,
  verifier: string,
  redirect: string,
  fetcher: typeof fetch = fetch,
) {
  const options = { signal: AbortSignal.timeout(10_000) };
  const token = await providerRequest(fetcher, 'https://discord.com/api/oauth2/token', {
    ...options,
    method: 'POST',
    body: new URLSearchParams({
      client_id: app,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
    }),
  });
  if (!token.ok) {
    await discardBody(token);
    throw new DiscordAuthorizationError();
  }
  const grant = tokenSchema.parse(
    await readJson(token, 16384, () => Error('Invalid provider response.')),
  );
  const profile = await providerRequest(fetcher, 'https://discord.com/api/v10/users/@me', {
    ...options,
    headers: { Authorization: `Bearer ${grant.access_token}` },
  });
  if (!profile.ok) {
    await discardBody(profile);
    throw new DiscordAuthorizationError();
  }
  const { id } = profileSchema.parse(
    await readJson(profile, 16384, () => Error('Invalid provider response.')),
  );
  return id;
}
