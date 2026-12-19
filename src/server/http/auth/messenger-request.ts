import { messengerUrl, type Messenger } from '../../core/messenger.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env } from '../../core/types.js';
import { cookieValue } from '../middlewares/session.js';
import { discordRequest } from './discord.js';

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
  return discordRequest(request, env, cookie);
}
