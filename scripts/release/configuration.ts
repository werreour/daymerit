import { discordId } from '../../src/shared/discord-auth.js';
import { z } from 'zod';
import {
  discordCredentials,
  whatsappCredentials,
} from '../../src/server/core/messenger-credentials.js';
import { infoOrigin } from '../../src/shared/config.js';
import { statsAccountId } from '../../src/shared/stats.js';
import { ReleaseError, required, targetOrigin } from './installation.js';
import { mailSender } from '../../src/shared/mail-sender.js';
import { previewWhatsAppPhones } from '../../src/shared/whatsapp-preview.js';
import { type Target, type WorkerConfig } from './worker-config.js';

const channels = [
  {
    credentials: discordCredentials,
    admin: 'DISCORD_ADMIN_USER_ID',
    pattern: discordId,
    error: 'Invalid Discord application ID or public key.',
  },
  {
    credentials: whatsappCredentials,
    admin: 'WHATSAPP_ADMIN_PHONE',
    pattern: z.string().regex(/^[1-9]\d{6,14}$/),
    error: 'Invalid WhatsApp number, account ID or verification token.',
  },
];

// Clear every field when a channel is disabled. Wrangler retains omitted secrets.
function messengerSecrets(target: Target, env: NodeJS.ProcessEnv) {
  const values: Record<string, string> = {};
  for (const { credentials, admin, pattern, error } of channels) {
    const fields = Object.keys(credentials.shape);
    const enabled = fields.some((key) => env[key]?.trim());
    for (const key of fields) {
      values[key] = enabled ? required(key, env) : 'disabled';
    }
    if (enabled && !credentials.safeParse(values).success) {
      throw new ReleaseError(error);
    }
    if (target === 'preview') {
      values[admin] = enabled ? required(admin, env) : 'disabled';
      if (enabled && !pattern.safeParse(values[admin]).success) {
        throw new ReleaseError(`Invalid preview restriction: ${admin}`);
      }
    }
  }
  const extra = env.WHATSAPP_EXTRA_PHONES?.trim();
  if (target === 'preview' && env.WHATSAPP_PHONE_NUMBER_ID?.trim() && extra) {
    const phones = previewWhatsAppPhones(`${values.WHATSAPP_ADMIN_PHONE},${extra}`);
    if (!phones) {
      throw new ReleaseError('Invalid preview restriction: WHATSAPP_EXTRA_PHONES');
    }
    values.WHATSAPP_ADMIN_PHONE = phones.join(',');
  }
  return values;
}

function statsOwner(env: NodeJS.ProcessEnv) {
  const id = env.STATS_ACCOUNT_ID?.trim();
  if (id && !statsAccountId.safeParse(id).success) {
    throw new ReleaseError('STATS_ACCOUNT_ID must be one Daymerit account ID.');
  }
  return id;
}

function previewSettings(env: NodeJS.ProcessEnv, username: string) {
  const domain = required('PREVIEW_ALLOWED_EMAIL_DOMAIN', env).toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) {
    throw new ReleaseError('Invalid preview restrictions.');
  }
  const liveUsername = required('PRODUCTION_TELEGRAM_BOT_USERNAME', env).replace(/^@/, '');
  if (username.toLowerCase() === liveUsername.toLowerCase()) {
    throw new ReleaseError('Preview requires a dedicated Telegram bot.');
  }
  return { PREVIEW_ALLOWED_EMAIL_DOMAIN: domain, ...telegramAdmin('preview', env) };
}

function telegramAdmin(target: Target, env: NodeJS.ProcessEnv) {
  const admin =
    target === 'preview'
      ? required('TELEGRAM_ADMIN_USER_ID', env)
      : env.TELEGRAM_ADMIN_USER_ID?.trim();
  if (admin && !/^[1-9]\d{0,19}$/.test(admin)) {
    throw new ReleaseError('TELEGRAM_ADMIN_USER_ID must be one positive numeric Telegram user ID.');
  }
  return admin ? { TELEGRAM_ADMIN_USER_ID: admin } : {};
}

export function runtimeValues(config: WorkerConfig, target: Target, env: NodeJS.ProcessEnv) {
  const read = (name: string) => required(name, env);
  const origin = `https://${config.routes[0].pattern}`;
  const expected = targetOrigin(target, env);
  if (expected !== origin || env.EMAIL_PREVIEW === 'true') {
    throw new ReleaseError('Invalid public origin or local email preview enabled.');
  }
  if (
    !/^[a-zA-Z0-9_-]{32,256}$/.test(read('TELEGRAM_WEBHOOK_SECRET')) ||
    read('PASSWORD_PEPPER').length < 32
  ) {
    throw new ReleaseError('Invalid webhook secret or password pepper.');
  }
  const sender = read('EMAIL_FROM');
  if (!mailSender(sender)) {
    throw new ReleaseError('Invalid EMAIL_FROM sender.');
  }
  const username = read('TELEGRAM_BOT_USERNAME').replace(/^@/, '');
  const statsId = target === 'production' ? statsOwner(env) : undefined;
  return {
    ...(target === 'preview' ? previewSettings(env, username) : telegramAdmin(target, env)),
    ...messengerSecrets(target, env),
    COLLECT_USAGE:
      target === 'preview' || (env.COLLECT_USAGE || String(Boolean(statsId))) === 'true'
        ? 'true'
        : 'false',
    // Clear legacy production secrets on upgrade. Only the dashboard receives live values.
    ...(target === 'production'
      ? { CF_ANALYTICS_API_TOKEN: 'disabled', STATS_ACCOUNT_ID: 'disabled' }
      : {}),
    DEPLOY_ENV: target,
    TELEGRAM_BOT_TOKEN: read('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_BOT_USERNAME: username,
    TELEGRAM_WEBHOOK_SECRET: read('TELEGRAM_WEBHOOK_SECRET'),
    XAI_API_KEY: read('XAI_API_KEY'),
    PASSWORD_PEPPER: read('PASSWORD_PEPPER'),
    XAI_MODEL: env.XAI_MODEL || 'grok-4.7',
    XAI_ROUTER_MODEL: env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    PUBLIC_URL: origin,
    INFO_URL: infoOrigin(origin, target === 'preview' ? env.PREVIEW_INFO_URL : env.INFO_URL),
    EMAIL_FROM: sender,
    RESEND_API_KEY: read('RESEND_API_KEY'),
  };
}

export function dashboardValues(config: WorkerConfig, target: Target, env: NodeJS.ProcessEnv) {
  const read = (key: string) => required(key, env);
  const username = read('TELEGRAM_BOT_USERNAME').replace(/^@/, '');
  if (target === 'preview') {
    const pepper = read('PASSWORD_PEPPER');
    if (pepper.length < 32) {
      throw new ReleaseError('Invalid password pepper.');
    }
    return {
      ...previewSettings(env, username),
      DEPLOY_ENV: target,
      TELEGRAM_BOT_USERNAME: username,
      PASSWORD_PEPPER: pepper,
      STATS_ACCOUNT_ID: 'disabled',
      CF_ANALYTICS_API_TOKEN: 'disabled',
    };
  }
  const statsId = statsOwner(env);
  // Wrangler preserves omitted secrets. Overwrite a previously deployed token on removal.
  const analytics: Record<string, string> = { CF_ANALYTICS_API_TOKEN: 'disabled' };
  if (statsId && env.CF_ANALYTICS_API_TOKEN?.trim()) {
    const token = read('CF_ANALYTICS_API_TOKEN');
    if (token === env.CLOUDFLARE_API_TOKEN?.trim()) {
      throw new ReleaseError('Use a dedicated read-only CF_ANALYTICS_API_TOKEN.');
    }
    analytics.CF_ANALYTICS_API_TOKEN = token;
    analytics.CF_ANALYTICS_ACCOUNT_ID = read('CLOUDFLARE_ACCOUNT_ID');
    analytics.CF_ANALYTICS_WORKER = config.name;
    analytics.CF_ANALYTICS_DATABASE_ID = config.d1_databases[0].database_id;
  }

  return {
    ...analytics,
    DEPLOY_ENV: 'production',
    STATS_ACCOUNT_ID: statsId || 'disabled',
    PASSWORD_PEPPER: statsId ? read('PASSWORD_PEPPER') : 'disabled',
    TELEGRAM_BOT_USERNAME: username,
  };
}
