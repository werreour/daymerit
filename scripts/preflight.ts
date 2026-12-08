import ts from 'typescript';
import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { publicOrigin } from '../src/shared/config.js';
if (existsSync('.env.production')) process.loadEnvFile('.env.production');
for (const key of ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_USERNAME', 'XAI_API_KEY', 'PASSWORD_PEPPER'])
  if (!process.env[key]?.trim()) throw Error('Missing production configuration: ' + key);
if (process.env.TELEGRAM_ALLOWED_USER_IDS?.trim() && !process.env.LEGACY_OWNER_ID?.trim())
  throw Error('Preserve LEGACY_OWNER_ID for an existing installation.');
const origin = publicOrigin(process.env.PUBLIC_URL);
const parsed = ts.parseConfigFileTextToJson(
  'wrangler.jsonc',
  readFileSync('wrangler.jsonc', 'utf8'),
);
if (parsed.error) throw Error('Invalid Wrangler JSONC configuration.');
const configValue: unknown = parsed.config;
const config = z
  .object({
    workers_dev: z.boolean().optional(),
    routes: z
      .array(z.object({ pattern: z.string(), custom_domain: z.boolean().optional() }))
      .optional(),
  })
  .parse(configValue);
if (config.workers_dev !== false) throw Error('workers.dev must remain disabled.');
if (
  !config.routes?.some((route) => route.custom_domain && route.pattern === new URL(origin).hostname)
)
  throw Error('Custom domain route must match PUBLIC_URL.');
if (process.env.EMAIL_PREVIEW === 'true')
  throw Error('Email preview must never be enabled in production.');

if (
  (process.env.PASSWORD_PEPPER?.length || 0) < 32 ||
  /^(replace-|change-me)/i.test(process.env.PASSWORD_PEPPER || '')
)
  throw Error('PASSWORD_PEPPER must contain at least 32 random characters.');

console.log('Local production configuration checks passed. No remote changes made.');
console.log(
  'Before activation: verify the sender domain, confirm Email Service eligibility, take a database backup, and test delivery.',
);
