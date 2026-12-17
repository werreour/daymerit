import { z } from 'zod';
import { calendarConflict } from '../../use-cases/auth/link-telegram.js';
import { fail, HttpError } from '../../../shared/errors.js';
import { parse } from '../../../shared/schemas.js';
import { hash } from '../../core/crypto.js';
import { discordConfig, messengerUrl, type Messenger } from '../../core/messenger.js';
import { randomSecret } from '../../core/passwords.js';
import { sessionStatus } from '../../core/session.js';
import type { Env } from '../../core/types.js';
import { denyDiscordRequest, findSessionByRequestHash } from '../../models/sessions.js';
import { inspectTelegramAuth, decideTelegramAuth } from '../../use-cases/auth/telegram-approval.js';
import { discordSender, snowflake } from '../../use-cases/bot/discord-client.js';
import { pkceS256Challenge } from '../../use-cases/oauth/validation.js';
import { browserSession, cookieValue } from '../middlewares/session.js';
import { json, privateResponse, readBody } from '../responses.js';

export const discordCalendarConflict = calendarConflict.replaceAll('Telegram', 'Discord');
const callback = '/api/auth/discord/callback';
const requestSchema = z.object({
  state: z.string().regex(/^[\w-]{43}$/),
  code: z.string().min(1).max(1024).nullable(),
});
const tokenSchema = z.object({
  access_token: z.string().regex(/^[\w.-]{1,2048}$/),
  token_type: z.literal('Bearer'),
});
const profileSchema = z.object({ id: snowflake });

// Only the browser holding the HttpOnly cookie can complete the OAuth redirect.
// The public state, internal approval handle and PKCE verifier must stay distinct.
async function binding(cookie: string, state: string) {
  const challenge = (await hash(`discord-request:${cookie}:${state}`)).slice(0, 43);
  const verifier = await hash(`discord-pkce:${cookie}:${state}`);
  return { challenge, verifier };
}

export async function messengerRequest(
  request: Request,
  env: Env,
  channel: Messenger,
  language: unknown,
  cookie = cookieValue(request),
) {
  if (channel !== 'discord') {
    const challenge = randomSecret();
    return { challenge, botUrl: messengerUrl(env, channel, challenge, language) };
  }
  const config = discordConfig(env);
  if (!config || !cookie) {
    fail('Discord is not configured.', 503);
  }
  const state = randomSecret();
  const { challenge, verifier } = await binding(cookie, state);
  const url = new URL('https://discord.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: config.appId,
    response_type: 'code',
    scope: 'identify applications.commands',
    integration_type: '1',
    prompt: 'consent',
    redirect_uri: new URL(callback, request.url).href,
    state,
    code_challenge_method: 'S256',
    code_challenge: await pkceS256Challenge(verifier),
  }).toString();
  return { challenge, botUrl: url.href };
}

async function discordIdentity(app: string, code: string, verifier: string, redirect: string) {
  const options = { redirect: 'manual', signal: AbortSignal.timeout(10000) } as const;
  const token = await fetch('https://discord.com/api/oauth2/token', {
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
    fail('Discord authorization failed.', 401);
  }
  const grant = tokenSchema.parse(await token.json());
  const profile = await fetch('https://discord.com/api/v10/users/@me', {
    ...options,
    headers: { Authorization: `Bearer ${grant.access_token}` },
  });
  if (!profile.ok) {
    fail('Discord authorization failed.', 401);
  }
  const { id } = profileSchema.parse(await profile.json());
  return id;
}

export async function completeDiscord(request: Request, env: Env) {
  const config = discordConfig(env);
  if (!config) {
    fail('Discord is not configured.', 503);
  }
  const { state, code } = parse(requestSchema, await readBody(request, 2048));
  const { challenge, verifier } = await binding(cookieValue(request), state);
  const requestHash = await hash(challenge);
  const pending = await findSessionByRequestHash(env, requestHash);
  const browser = await browserSession(request, env);
  if (
    !pending ||
    pending.auth_method !== 'discord' ||
    sessionStatus(pending) !== 'pending' ||
    !browser ||
    (pending.purpose === 'login'
      ? browser.cookie_hash !== pending.cookie_hash
      : sessionStatus(browser) !== 'approved' || browser.user_id !== pending.target_user_id)
  ) {
    fail('This sign-in request has expired.', 410);
  }
  if (!code) {
    await denyDiscordRequest(env, requestHash);
    return json({ status: 'denied' });
  }
  try {
    const id = await discordIdentity(
      config.appId,
      code,
      verifier,
      new URL(callback, request.url).href,
    );
    if (env.DEPLOY_ENV === 'preview' && env.DISCORD_ADMIN_USER_ID !== id) {
      fail('Account unavailable.', 403);
    }
    const sender = await discordSender(config.appId, id);
    const inspected = await inspectTelegramAuth(env, challenge, sender);
    if (inspected.choice) {
      return json({ status: 'pending', bot: config.appId });
    }
    await decideTelegramAuth(env, challenge, sender, 'approve');
    return json({ status: 'approved', bot: pending.purpose === 'link' ? config.appId : null });
  } catch (error) {
    const conflict =
      pending.purpose === 'link' &&
      error instanceof HttpError &&
      error.message === calendarConflict;
    await denyDiscordRequest(env, requestHash, conflict);
    if (conflict) {
      fail(discordCalendarConflict, 409);
    }
    throw error;
  }
}

// A cross-site navigation cannot send our SameSite=Strict cookie. Finish from
// a same-origin document without exposing the code to the SPA or third parties.
export function discordCallback() {
  const nonce = randomSecret();
  const page = `<!doctype html><meta charset="utf-8"><title>Daymerit</title>
  <script nonce="${nonce}">
  const params = new URLSearchParams(location.search);
  history.replaceState(null, '', location.pathname);
  async function finish() {
    const res = await fetch('/api/auth/discord/complete', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ state:params.get('state'), code:params.has('error') ? null : params.get('code') })
    });
    if (res.ok) {
      const result = await res.json();
      if (result.bot) {
        location.replace('https://discord.com/users/' + result.bot);
        return;
      }
    }
    closeOrReturn();
  }
  function closeOrReturn() {
    window.close();
    location.replace('/');
  }
  finish().catch(closeOrReturn);
  </script>`;
  const response = privateResponse(
    new Response(page, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      },
    }),
  );
  response.headers.set('Referrer-Policy', 'same-origin');
  return response;
}
