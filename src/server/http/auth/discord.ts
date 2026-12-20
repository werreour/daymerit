import { discordSender } from '../../core/messenger.js';
import {
  DiscordAuthorizationError,
  discordIdentity,
  discordAuthorizationUrl,
} from '../../integrations/discord/oauth.js';
import { z } from 'zod';
import { failCode, HttpError } from '../../../shared/errors.js';
import { parse } from '../../../shared/schemas.js';
import { hash } from '../../core/crypto.js';
import { discordConfig } from '../../core/messenger.js';
import { randomSecret } from '../../core/passwords.js';
import { sessionStatus } from '../../core/session.js';
import type { Env } from '../../core/types.js';

import { denyDiscordRequest, findSessionByRequestHash } from '../../models/auth-requests.js';
import { inspectTelegramAuth, decideTelegramAuth } from '../../use-cases/auth/telegram-approval.js';
import { pkceS256Challenge } from '../../use-cases/oauth/validation.js';
import { browserSession, cookieValue } from '../middlewares/session.js';
import { json, privateResponse, readBody } from '../responses.js';

const callback = '/api/auth/discord/callback';
const requestSchema = z.object({
  state: z.string().regex(/^[\w-]{43}$/),
  code: z.string().min(1).max(1024).nullable(),
});
// Only the browser holding the HttpOnly cookie can complete the OAuth redirect.
// The public state, internal approval handle and PKCE verifier must stay distinct.
async function binding(cookie: string, state: string) {
  const challenge = (await hash(`discord-request:${cookie}:${state}`)).slice(0, 43);
  const verifier = await hash(`discord-pkce:${cookie}:${state}`);
  return { challenge, verifier };
}

export async function discordRequest(request: Request, env: Env, cookie: string) {
  const config = discordConfig(env);
  if (!config || !cookie) {
    failCode('DISCORD_UNAVAILABLE', 503);
  }
  const state = randomSecret();
  const { challenge, verifier } = await binding(cookie, state);
  const botUrl = discordAuthorizationUrl(
    config.appId,
    state,
    new URL(callback, request.url).href,
    await pkceS256Challenge(verifier),
  );
  return { challenge, botUrl };
}

export async function completeDiscord(request: Request, env: Env) {
  const config = discordConfig(env);
  if (!config) {
    failCode('DISCORD_UNAVAILABLE', 503);
  }
  const { state, code } = parse(requestSchema, await readBody(request, 2048));
  const { challenge, verifier } = await binding(cookieValue(request), state);
  const requestHash = await hash(challenge);
  const pending = await findSessionByRequestHash(env, requestHash);
  const browser = await browserSession(request, env);
  if (
    !pending ||
    pending.provider !== 'discord' ||
    sessionStatus(pending) !== 'pending' ||
    !browser ||
    (pending.purpose === 'login'
      ? browser.cookie_hash !== pending.cookie_hash
      : sessionStatus(browser) !== 'approved' ||
        browser.cookie_hash !== pending.session_hash ||
        browser.user_id !== pending.target_user_id)
  ) {
    failCode('SIGN_IN_EXPIRED', 410);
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
      failCode('ACCOUNT_UNAVAILABLE', 403, undefined, 'Account unavailable.');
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
      error.applicationCode === 'MESSENGER_CALENDAR_CONFLICT';
    await denyDiscordRequest(env, requestHash, conflict);
    if (error instanceof DiscordAuthorizationError) {
      failCode('DISCORD_AUTH_FAILED', 401, undefined, error.message);
    }
    if (conflict) {
      failCode('DISCORD_CALENDAR_CONFLICT', 409);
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
