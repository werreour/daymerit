import { statsAccountId } from '../../src/shared/stats.js';
import { ReleaseError, required, targetOrigin } from './installation.js';
import { mailSender } from '../../src/shared/mail-sender.js';
import { previewWhatsAppPhones } from '../../src/shared/whatsapp-preview.js';
import { type Target, type WorkerConfig } from './worker-config.js';

// Clear every field when a channel is disabled. Wrangler retains omitted secrets.
function messengerSecrets(target: Target, env: NodeJS.ProcessEnv) {
  const values: Record<string, string> = {};
  const channels = [
    {
      fields: ['DISCORD_APPLICATION_ID', 'DISCORD_BOT_TOKEN', 'DISCORD_PUBLIC_KEY'],
      admin: 'DISCORD_ADMIN_USER_ID',
      pattern: /^[1-9]\d{15,19}$/,
    },
    {
      fields: [
        'WHATSAPP_PHONE_NUMBER_ID',
        'WHATSAPP_PHONE_NUMBER',
        'WHATSAPP_BUSINESS_ACCOUNT_ID',
        'WHATSAPP_ACCESS_TOKEN',
        'WHATSAPP_APP_SECRET',
        'WHATSAPP_VERIFY_TOKEN',
      ],
      admin: 'WHATSAPP_ADMIN_PHONE',
      pattern: /^[1-9]\d{6,14}$/,
    },
  ];
  for (const { fields, admin, pattern } of channels) {
    const enabled = fields.some((key) => env[key]?.trim());
    for (const key of fields) {
      values[key] = enabled ? required(key, env) : 'disabled';
    }
    if (target === 'preview') {
      values[admin] = enabled ? required(admin, env) : 'disabled';
      if (enabled && !pattern.test(values[admin])) {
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
  if (
    env.DISCORD_APPLICATION_ID?.trim() &&
    (!/^[1-9]\d{15,19}$/.test(values.DISCORD_APPLICATION_ID ?? '') ||
      !/^[a-f0-9]{64}$/i.test(values.DISCORD_PUBLIC_KEY ?? ''))
  ) {
    throw new ReleaseError('Invalid Discord application ID or public key.');
  }
  if (
    env.WHATSAPP_PHONE_NUMBER_ID?.trim() &&
    (!/^\d+$/.test(values.WHATSAPP_PHONE_NUMBER_ID ?? '') ||
      !/^\d+$/.test(values.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '') ||
      !/^\d{7,15}$/.test(values.WHATSAPP_PHONE_NUMBER ?? '') ||
      (values.WHATSAPP_VERIFY_TOKEN ?? '').length < 32)
  ) {
    throw new ReleaseError('Invalid WhatsApp number, account ID or verification token.');
  }
  return values;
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
  const adminId =
    target === 'preview' ? read('TELEGRAM_ADMIN_USER_ID') : env.TELEGRAM_ADMIN_USER_ID?.trim();
  if (adminId && !/^[1-9]\d{0,19}$/.test(adminId)) {
    throw new ReleaseError('TELEGRAM_ADMIN_USER_ID must be one positive numeric Telegram user ID.');
  }
  const statsId = target === 'production' ? env.STATS_ACCOUNT_ID?.trim() : undefined;
  if (statsId && !statsAccountId.safeParse(statsId).success) {
    throw new ReleaseError('STATS_ACCOUNT_ID must be one Daymerit account ID.');
  }
  // Wrangler preserves omitted secrets. Overwrite a previously deployed token on removal.
  const analytics: Record<string, string> =
    target === 'production' ? { CF_ANALYTICS_API_TOKEN: 'disabled' } : {};
  if (target === 'production' && statsId && env.CF_ANALYTICS_API_TOKEN?.trim()) {
    const token = read('CF_ANALYTICS_API_TOKEN');
    if (token === env.CLOUDFLARE_API_TOKEN?.trim()) {
      throw new ReleaseError('Use a dedicated read-only CF_ANALYTICS_API_TOKEN.');
    }
    analytics.CF_ANALYTICS_API_TOKEN = token;
    analytics.CF_ANALYTICS_ACCOUNT_ID = read('CLOUDFLARE_ACCOUNT_ID');
    analytics.CF_ANALYTICS_WORKER = config.name;
    analytics.CF_ANALYTICS_DATABASE_ID = config.d1_databases[0].database_id;
  }
  const preview: Record<string, string> = {};
  if (target === 'preview') {
    const domain = read('PREVIEW_ALLOWED_EMAIL_DOMAIN').toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) {
      throw new ReleaseError('Invalid preview restrictions.');
    }
    if (
      username.toLowerCase() ===
      read('PRODUCTION_TELEGRAM_BOT_USERNAME').replace(/^@/, '').toLowerCase()
    ) {
      throw new ReleaseError('Preview requires a dedicated Telegram bot.');
    }
    preview.PREVIEW_ALLOWED_EMAIL_DOMAIN = domain;
  }
  return {
    ...preview,
    ...messengerSecrets(target, env),
    ...analytics,
    // Explicitly replace any earlier owner when the environment secret is removed.
    STATS_ACCOUNT_ID: statsId || 'disabled',
    DEPLOY_ENV: target,
    TELEGRAM_BOT_TOKEN: read('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_BOT_USERNAME: username,
    ...(adminId ? { TELEGRAM_ADMIN_USER_ID: adminId } : {}),
    TELEGRAM_WEBHOOK_SECRET: read('TELEGRAM_WEBHOOK_SECRET'),
    XAI_API_KEY: read('XAI_API_KEY'),
    PASSWORD_PEPPER: read('PASSWORD_PEPPER'),
    XAI_MODEL: env.XAI_MODEL || 'grok-4.7',
    XAI_ROUTER_MODEL: env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    PUBLIC_URL: origin,
    EMAIL_FROM: sender,
    RESEND_API_KEY: read('RESEND_API_KEY'),
  };
}
