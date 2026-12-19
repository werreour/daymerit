import { z } from 'zod';
export const discordId = z.string().regex(/^[1-9]\d{15,19}$/);

export function validDiscordUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (
    url.origin !== 'https://discord.com' ||
    url.pathname !== '/oauth2/authorize' ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return false;
  }
  const params = url.searchParams;
  return (
    params.size === 9 &&
    params.get('response_type') === 'code' &&
    params.get('scope') === 'identify applications.commands' &&
    params.get('integration_type') === '1' &&
    params.get('prompt') === 'consent' &&
    params.get('redirect_uri') === `${location.origin}/api/auth/discord/callback` &&
    params.get('code_challenge_method') === 'S256' &&
    discordId.safeParse(params.get('client_id')).success &&
    ['state', 'code_challenge'].every((key) => /^[\w-]{43}$/.test(params.get(key) ?? ''))
  );
}
