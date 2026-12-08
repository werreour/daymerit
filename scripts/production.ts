import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { DEFAULT_PUBLIC_URL, publicOrigin } from '../src/shared/config.js';
let origin = DEFAULT_PUBLIC_URL;
class SetupError extends Error {}
function requireValue(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new SetupError('Fill ' + name + ' in .env.production');
  return value;
}
async function run(command: string, args: string[], input?: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [input === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit'],
      env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false' },
    });
    if (input !== undefined) child.stdin?.end(input);
    child.on('error', () => reject(new SetupError(command + ' could not start')));
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new SetupError(command + ' failed (' + code + ')')),
    );
  });
}
async function main() {
  process.loadEnvFile('.env.production');
  chmodSync('.env.production', 0o600);
  origin = publicOrigin(process.env.PUBLIC_URL);
  const values = {
    TELEGRAM_BOT_TOKEN: requireValue('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_BOT_USERNAME: requireValue('TELEGRAM_BOT_USERNAME'),
    TELEGRAM_ALLOWED_USER_IDS: process.env.TELEGRAM_ALLOWED_USER_IDS || '',
    XAI_API_KEY: requireValue('XAI_API_KEY'),
    APP_TOKEN: '',
    PASSWORD_PEPPER: requireValue('PASSWORD_PEPPER'),
    TELEGRAM_WEBHOOK_SECRET: '',
    XAI_MODEL: '',
    XAI_ROUTER_MODEL: '',
    PUBLIC_URL: origin,
    LEGACY_OWNER_ID: '',
    EMAIL_FROM: process.env.EMAIL_FROM || 'Daymerit <noreply@automation.daymerit.io>',
    RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  };
  values.TELEGRAM_BOT_USERNAME = values.TELEGRAM_BOT_USERNAME.replace(/^@/, '');
  if (
    values.TELEGRAM_ALLOWED_USER_IDS &&
    !/^\d+(?:[\s,]+\d+)*$/.test(values.TELEGRAM_ALLOWED_USER_IDS)
  )
    throw new SetupError('Allowed IDs must be positive numeric Telegram user IDs');
  const telegram = async (method: string, data: Record<string, unknown> = {}) => {
    const response = await fetch(
      'https://api.telegram.org/bot' + values.TELEGRAM_BOT_TOKEN + '/' + method,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(30000),
      },
    );
    const result = z
      .object({ ok: z.boolean(), error_code: z.number().optional(), result: z.unknown() })
      .parse(await response.json());
    if (!result.ok)
      throw new SetupError('Telegram ' + method + ' failed (' + result.error_code + ')');
    return result.result;
  };
  const me = z.object({ username: z.string() }).parse(await telegram('getMe'));
  if (me.username.toLowerCase() !== values.TELEGRAM_BOT_USERNAME.toLowerCase())
    throw new SetupError('Production bot username does not match its token');
  console.log('Verified production bot @' + me.username);
  if (!existsSync('.production-token'))
    writeFileSync('.production-token', randomBytes(32).toString('base64url'), { mode: 0o600 });
  chmodSync('.production-token', 0o600);
  values.APP_TOKEN = readFileSync('.production-token', 'utf8').trim();
  if (values.APP_TOKEN.length < 32)
    throw new SetupError('Production internal token must contain at least 32 characters');
  values.TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  if (!values.TELEGRAM_WEBHOOK_SECRET) {
    values.TELEGRAM_WEBHOOK_SECRET = randomBytes(32).toString('base64url');
    appendFileSync(
      '.env.production',
      '\nTELEGRAM_WEBHOOK_SECRET=' + values.TELEGRAM_WEBHOOK_SECRET + '\n',
    );
  }
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(values.TELEGRAM_WEBHOOK_SECRET))
    throw new SetupError(
      'Webhook secret must contain 32–256 letters, digits, underscores or hyphens',
    );
  values.XAI_MODEL = process.env.XAI_MODEL || 'grok-4.7';
  values.XAI_ROUTER_MODEL = process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning';
  values.PUBLIC_URL = origin;
  values.LEGACY_OWNER_ID =
    process.env.LEGACY_OWNER_ID || values.TELEGRAM_ALLOWED_USER_IDS.split(/[\s,]+/)[0] || '';
  if (!process.env.LEGACY_OWNER_ID)
    appendFileSync('.env.production', '\nLEGACY_OWNER_ID=' + values.LEGACY_OWNER_ID + '\n');
  const mode = process.argv[2];
  if (!['deploy', 'webhook'].includes(mode || ''))
    throw new SetupError('Use npm run deploy or npm run webhook:setup');
  if (mode === 'deploy') {
    await run('npm', ['run', 'quality']);
    await run('npm', ['run', 'preflight']);
    await run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote']);
    await run('npx', ['wrangler', 'secret', 'bulk'], JSON.stringify(values));
    await run('npx', ['wrangler', 'deploy']);
  }
  // Verify public routing and authentication before sending Telegram to this URL.
  for (const secret of [null, 'incorrect-webhook-secret']) {
    const response = await fetch(origin + '/webhook', {
      method: 'POST',
      headers: secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {},
      body: '{}',
    });
    if (response.status !== 403)
      throw new SetupError('Webhook must reject requests without its secret');
  }
  const probe = await fetch(origin + '/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': values.TELEGRAM_WEBHOOK_SECRET,
    },
    body: 'null',
  });
  if (probe.status !== 400) throw new SetupError('Webhook configuration check failed');
  await telegram('setWebhook', {
    url: origin + '/webhook',
    secret_token: values.TELEGRAM_WEBHOOK_SECRET,
    max_connections: 1,
    allowed_updates: ['message', 'callback_query'],
  });
  const webhook = z
    .object({ url: z.string(), max_connections: z.number(), pending_update_count: z.number() })
    .parse(await telegram('getWebhookInfo'));
  if (webhook.url !== origin + '/webhook' || webhook.max_connections !== 1)
    throw new SetupError('Telegram webhook verification failed');
  console.log(
    'Verified webhook: ' + webhook.url + ' (pending updates: ' + webhook.pending_update_count + ')',
  );
}
main().catch((error) => {
  console.error(
    error instanceof SetupError
      ? error.message
      : error instanceof Error &&
          error.cause &&
          typeof error.cause === 'object' &&
          'code' in error.cause &&
          error.cause.code === 'ENOTFOUND'
        ? 'The custom domain is deployed, but this resolver has not refreshed DNS yet. Retry npm run webhook:setup shortly.'
        : 'Production setup failed. Credentials were not printed. Check connectivity and retry.',
  );
  process.exitCode = 1;
});
