import { type Target, type WorkerConfig } from './worker-config.js';

// Only fixed operator guidance belongs here. Keep service responses and secret values private.
export class ReleaseError extends Error {}

export function required(name: string, env: NodeJS.ProcessEnv = process.env) {
  const value = env[name]?.trim();
  if (!value || /^(change-me|replace-)/i.test(value)) {
    throw new ReleaseError(`Missing release setting: ${name}`);
  }
  return value;
}

export function runtimeValues(config: WorkerConfig, target: Target, env: NodeJS.ProcessEnv) {
  const read = (name: string) => required(name, env);
  const origin = `https://${config.routes[0].pattern}`;
  if ((env.PUBLIC_URL && env.PUBLIC_URL !== origin) || env.EMAIL_PREVIEW === 'true') {
    throw new ReleaseError('Invalid public origin or local email preview enabled.');
  }
  if (
    !/^[a-zA-Z0-9_-]{32,256}$/.test(read('TELEGRAM_WEBHOOK_SECRET')) ||
    read('PASSWORD_PEPPER').length < 32
  ) {
    throw new ReleaseError('Invalid webhook secret or password pepper.');
  }
  const username = read('TELEGRAM_BOT_USERNAME').replace(/^@/, '');
  const preview: Record<string, string> = {};
  if (target === 'preview') {
    const owner = read('PREVIEW_TELEGRAM_USER_ID');
    const domain = read('PREVIEW_ALLOWED_EMAIL_DOMAIN').toLowerCase().replace(/^@/, '');
    if (!/^[1-9]\d{0,19}$/.test(owner) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) {
      throw new ReleaseError('Invalid preview restrictions.');
    }
    if (
      username.toLowerCase() ===
      read('PRODUCTION_TELEGRAM_BOT_USERNAME').replace(/^@/, '').toLowerCase()
    ) {
      throw new ReleaseError('Preview requires a dedicated Telegram bot.');
    }
    preview.PREVIEW_TELEGRAM_USER_ID = owner;
    preview.PREVIEW_ALLOWED_EMAIL_DOMAIN = domain;
  }
  return {
    ...preview,
    DEPLOY_ENV: target,
    TELEGRAM_BOT_TOKEN: read('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_BOT_USERNAME: username,
    TELEGRAM_WEBHOOK_SECRET: read('TELEGRAM_WEBHOOK_SECRET'),
    XAI_API_KEY: read('XAI_API_KEY'),
    PASSWORD_PEPPER: read('PASSWORD_PEPPER'),
    XAI_MODEL: env.XAI_MODEL || 'grok-4.7',
    XAI_ROUTER_MODEL: env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    PUBLIC_URL: origin,
    EMAIL_FROM:
      target === 'preview'
        ? read('EMAIL_FROM')
        : env.EMAIL_FROM || 'Daymerit <noreply@automation.daymerit.io>',
    RESEND_API_KEY: config.send_email ? env.RESEND_API_KEY || '' : read('RESEND_API_KEY'),
  };
}
