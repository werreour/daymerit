import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
export function localConfig() {
  if (!existsSync('.local-api-token'))
    writeFileSync('.local-api-token', randomBytes(32).toString('base64url'), { mode: 0o600 });
  const token = readFileSync('.local-api-token', 'utf8').trim();
  if (!existsSync('.local-password-pepper'))
    writeFileSync('.local-password-pepper', randomBytes(32).toString('base64url'), { mode: 0o600 });
  const pepper = readFileSync('.local-password-pepper', 'utf8').trim();
  return {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_ALLOWED_USER_IDS: process.env.TELEGRAM_ALLOWED_USER_IDS || '',
    TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_TOKEN
      ? process.env.TELEGRAM_BOT_USERNAME || 'Trtatatabot'
      : '',
    APP_TOKEN: token,
    PASSWORD_PEPPER: process.env.PASSWORD_PEPPER || pepper,
    EMAIL_PREVIEW: 'true',
    PUBLIC_URL: 'http://127.0.0.1:8766',
    LEGACY_OWNER_ID:
      process.env.LEGACY_OWNER_ID ||
      (process.env.TELEGRAM_ALLOWED_USER_IDS || '').split(/[\s,]+/)[0],
  };
}
if (process.argv[1]?.endsWith('/local-config.ts')) {
  const config = localConfig();
  if (!process.env.LEGACY_OWNER_ID && config.LEGACY_OWNER_ID) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync('.env', '\nLEGACY_OWNER_ID=' + config.LEGACY_OWNER_ID + '\n');
  }
  // The bot token stays in the local bot process. The Worker needs its username and allowlist.
  const { TELEGRAM_BOT_TOKEN: _botToken, ...workerConfig } = config;
  writeFileSync(
    '.dev.vars',
    Object.entries(workerConfig)
      .map(([name, value]) => name + '=' + JSON.stringify(value))
      .join('\n') + '\n',
    { mode: 0o600 },
  );
  chmodSync('.dev.vars', 0o600);
  console.log('Prepared local Telegram authentication.');
}
