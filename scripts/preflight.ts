import { existsSync } from 'node:fs';
import { DEFAULT_PUBLIC_URL, publicOrigin } from '../src/shared/config.js';
import { checkWorkerConfig } from './support/worker-config.js';

const REQUIRED_PRODUCTION_KEYS = [
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_BOT_USERNAME',
  'XAI_API_KEY',
  'PASSWORD_PEPPER',
] as const;

function runConfigOnlyCheck(): void {
  checkWorkerConfig(DEFAULT_PUBLIC_URL);
  console.log(
    'Worker custom domain, disabled preview URLs, and native rate-limit bindings checked.',
  );
}

function runFullPreflight(): void {
  if (existsSync('.env.production')) {
    process.loadEnvFile('.env.production');
  }
  for (const key of REQUIRED_PRODUCTION_KEYS) {
    if (!process.env[key]?.trim()) {
      throw Error(`Missing production configuration: ${key}`);
    }
  }
  const origin = publicOrigin(process.env.PUBLIC_URL);
  checkWorkerConfig(origin);
  if (process.env.EMAIL_PREVIEW === 'true') {
    throw Error('Email preview must never be enabled in production.');
  }
  const pepper = process.env.PASSWORD_PEPPER || '';
  if (pepper.length < 32 || /^(replace-|change-me)/i.test(pepper)) {
    throw Error('PASSWORD_PEPPER must contain at least 32 random characters.');
  }
  console.log('Local production configuration checks passed. No remote changes made.');
  console.log(
    'Before activation: verify the sender domain and configured email provider, take a database backup, and test delivery.',
  );
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--config-only') {
  runConfigOnlyCheck();
} else if (args.length === 0) {
  runFullPreflight();
} else {
  throw Error('Usage: tsx scripts/preflight.ts [--config-only]');
}
