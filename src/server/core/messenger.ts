import { discordId } from '../../shared/discord-auth.js';
import { hash } from './crypto.js';
import { discordCredentials, whatsappCredentials } from './messenger-credentials.js';
import { previewConfigured } from './preview.js';
import { whatsappAuthUrl } from '../../shared/whatsapp-auth.js';
import { previewWhatsAppPhones } from '../../shared/whatsapp-preview.js';
import { telegramAuthUrl } from '../../shared/config.js';
import { failCode } from '../../shared/errors.js';
import type { Env } from './types.js';

export type Messenger = 'telegram' | 'whatsapp' | 'discord';

// Only server-side adapters construct identities. The legacy telegram_user_id
// session column holds the claimed chat identity, scoped by auth_method.
export function messengerFor(sender: string): Messenger {
  if (sender.startsWith('dc:')) {
    return 'discord';
  }
  return sender.startsWith('wa:') ? 'whatsapp' : 'telegram';
}

export function discordConfig(env: Env) {
  const { DISCORD_GATEWAY: gateway, XAI_API_KEY: key } = env;
  if (
    env.DEPLOY_ENV === 'preview' &&
    (!previewConfigured(env) || !discordId.safeParse(env.DISCORD_ADMIN_USER_ID).success)
  ) {
    return null;
  }
  const credentials = discordCredentials.safeParse(env);
  if (!credentials.success || !gateway || !key) {
    return null;
  }
  const {
    DISCORD_APPLICATION_ID: appId,
    DISCORD_PUBLIC_KEY: publicKey,
    DISCORD_BOT_TOKEN: token,
  } = credentials.data;
  return { appId, publicKey, token, gateway, key };
}
export type DiscordConfig = NonNullable<ReturnType<typeof discordConfig>>;

export function whatsappConfig(env: Env) {
  const previewPhones =
    env.DEPLOY_ENV === 'preview' ? previewWhatsAppPhones(env.WHATSAPP_ADMIN_PHONE) : undefined;
  if (previewPhones === null || (previewPhones && !previewConfigured(env))) {
    return null;
  }
  const credentials = whatsappCredentials.safeParse(env);
  if (!credentials.success || !env.XAI_API_KEY) {
    return null;
  }
  const {
    WHATSAPP_ACCESS_TOKEN: token,
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: verify,
    WHATSAPP_PHONE_NUMBER_ID: phoneId,
    WHATSAPP_PHONE_NUMBER: phone,
    WHATSAPP_BUSINESS_ACCOUNT_ID: businessId,
  } = credentials.data;
  return {
    token,
    secret,
    verify,
    phoneId,
    phone,
    businessId,
    key: env.XAI_API_KEY,
    ...(previewPhones && { previewPhones }),
  };
}

export type WhatsAppConfig = NonNullable<ReturnType<typeof whatsappConfig>>;

export function messengerUrl(
  env: Env,
  channel: Exclude<Messenger, 'discord'>,
  challenge: string,
  language: unknown,
) {
  if (channel === 'whatsapp') {
    const config = whatsappConfig(env);
    if (!config) {
      failCode('WHATSAPP_UNAVAILABLE', 503);
    }
    return whatsappAuthUrl(config.phone, challenge, language);
  }
  if (!env.TELEGRAM_BOT_USERNAME || (!env.dashboard && !env.TELEGRAM_BOT_TOKEN)) {
    failCode('TELEGRAM_UNAVAILABLE', 503, undefined, 'Telegram sign-in is not configured.');
  }
  return telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge);
}

export async function discordSender(app: string, user: string) {
  return `dc:${await hash(`${app}:${user}`)}`;
}

export async function whatsappSender(business: string, identity: string) {
  return `wa:${await hash(`${business}:${identity}`)}`;
}

export async function previewSignInIds(
  env: Env,
  discord = discordConfig(env),
  whatsapp = whatsappConfig(env),
) {
  if (!previewConfigured(env)) {
    return [];
  }
  // In preview a provider can stay linked after the permitted tester changes.
  // Be conservative for opaque WhatsApp identifiers we cannot match to a verified phone.
  return [
    env.TELEGRAM_ADMIN_USER_ID ?? '',
    ...(discord && env.DISCORD_ADMIN_USER_ID
      ? [await discordSender(discord.appId, env.DISCORD_ADMIN_USER_ID)]
      : []),
    ...(whatsapp?.previewPhones
      ? await Promise.all(
          whatsapp.previewPhones.map((phone) => whatsappSender(whatsapp.businessId, phone)),
        )
      : []),
  ];
}
