import { previewConfigured } from './preview.js';
import { whatsappAuthUrl } from '../../shared/whatsapp-auth.js';
import { previewWhatsAppPhones } from '../../shared/whatsapp-preview.js';
import { telegramAuthUrl } from '../../shared/config.js';
import { fail } from '../../shared/errors.js';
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
  const {
    DISCORD_APPLICATION_ID: appId,
    DISCORD_PUBLIC_KEY: publicKey,
    DISCORD_BOT_TOKEN: token,
    DISCORD_GATEWAY: gateway,
    XAI_API_KEY: key,
  } = env;
  if (
    (env.DEPLOY_ENV === 'preview' &&
      (!previewConfigured(env) || !/^[1-9]\d{15,19}$/.test(env.DISCORD_ADMIN_USER_ID ?? ''))) ||
    !appId ||
    !/^[1-9]\d{15,19}$/.test(appId) ||
    !publicKey ||
    !/^[a-f0-9]{64}$/i.test(publicKey) ||
    !token ||
    !gateway ||
    !key
  ) {
    return null;
  }
  return { appId, publicKey, token, gateway, key };
}
export type DiscordConfig = NonNullable<ReturnType<typeof discordConfig>>;

export function whatsappConfig(env: Env) {
  const {
    WHATSAPP_ACCESS_TOKEN: token,
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: verify,
    WHATSAPP_PHONE_NUMBER_ID: phoneId,
    WHATSAPP_PHONE_NUMBER: phone,
    WHATSAPP_BUSINESS_ACCOUNT_ID: businessId,
  } = env;
  const previewPhones =
    env.DEPLOY_ENV === 'preview' ? previewWhatsAppPhones(env.WHATSAPP_ADMIN_PHONE) : undefined;
  if (
    previewPhones === null ||
    (previewPhones && !previewConfigured(env)) ||
    !token ||
    !secret ||
    !verify ||
    verify.length < 32 ||
    !phoneId ||
    !phone ||
    !businessId ||
    !/^\d{7,15}$/.test(phone) ||
    !/^\d+$/.test(phoneId) ||
    !/^\d+$/.test(businessId) ||
    !env.XAI_API_KEY
  ) {
    return null;
  }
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
      fail('WhatsApp is not configured.', 503);
    }
    return whatsappAuthUrl(config.phone, challenge, language);
  }
  if (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN) {
    fail('Telegram sign-in is not configured.', 503);
  }
  return telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge);
}
