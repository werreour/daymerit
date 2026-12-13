import { ReleaseError, required, targetOrigin } from './installation.js';
import { mailSender } from '../../src/shared/mail-sender.js';
import { type Target, type WorkerConfig } from './worker-config.js';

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
