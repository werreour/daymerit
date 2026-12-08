import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

function ensureLocalSecret(filePath: string): string {
  if (!existsSync(filePath)) {
    writeFileSync(filePath, randomBytes(32).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(filePath, 'utf8').trim();
}

export function localConfig() {
  const pepper = ensureLocalSecret('.local-password-pepper');
  const webhookSecret = ensureLocalSecret('.local-webhook-secret');
  return {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_TOKEN
      ? process.env.TELEGRAM_BOT_USERNAME || ''
      : '',
    TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET || webhookSecret,
    XAI_API_KEY: process.env.XAI_API_KEY || '',
    XAI_MODEL: process.env.XAI_MODEL || 'grok-4.7',
    XAI_ROUTER_MODEL: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    PASSWORD_PEPPER: process.env.PASSWORD_PEPPER || pepper,
    EMAIL_PREVIEW: 'true',
    PUBLIC_URL: 'http://127.0.0.1:8766',
  };
}

if (process.argv[1]?.endsWith('/local-config.ts')) {
  // Local polling forwards updates to the same authenticated webhook used in production.
  const lines = Object.entries(localConfig())
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${JSON.stringify(value)}`);
  writeFileSync('.dev.vars', `${lines.join('\n')}\n`, { mode: 0o600 });
  chmodSync('.dev.vars', 0o600);
  console.log('Prepared local Telegram authentication.');
}
