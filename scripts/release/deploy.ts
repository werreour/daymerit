import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync } from 'node:fs';
import { GrammyError, type Api } from 'grammy/web';
import { createTelegramApi } from '../../src/server/use-cases/bot/telegram-client.js';
import { publicOrigin } from '../../src/shared/config.js';
class SetupError extends Error {}
function requireValue(name: string) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new SetupError(`Fill ${name} in .env.production`);
  }
  return value;
}
async function run(command: string, args: string[], input?: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: [input === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit'],
      env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false' },
    });
    if (input !== undefined) {
      child.stdin?.end(input);
    }
    child.on('error', () => reject(new SetupError(`${command} could not start`)));
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new SetupError(`${command} failed (${code})`)),
    );
  });
}
type ProductionValues = ReturnType<typeof loadConfiguration>;

function loadConfiguration() {
  process.loadEnvFile('.env.production');
  chmodSync('.env.production', 0o600);
  const origin = publicOrigin(process.env.PUBLIC_URL);
  const values = {
    TELEGRAM_BOT_TOKEN: requireValue('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_BOT_USERNAME: requireValue('TELEGRAM_BOT_USERNAME'),
    XAI_API_KEY: requireValue('XAI_API_KEY'),
    PASSWORD_PEPPER: requireValue('PASSWORD_PEPPER'),
    TELEGRAM_WEBHOOK_SECRET: '',
    XAI_MODEL: process.env.XAI_MODEL || 'grok-4.7',
    XAI_ROUTER_MODEL: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    PUBLIC_URL: origin,
    EMAIL_FROM: process.env.EMAIL_FROM || 'Daymerit <noreply@automation.daymerit.io>',
    RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  };
  values.TELEGRAM_BOT_USERNAME = values.TELEGRAM_BOT_USERNAME.replace(/^@/, '');
  return values;
}

async function verifyBot(telegram: Api, expectedUsername: string) {
  const me = await telegram.getMe();
  if (!me.username || me.username.toLowerCase() !== expectedUsername.toLowerCase()) {
    throw new SetupError('Production bot username does not match its token');
  }
  console.log(`Verified production bot @${me.username}`);
}

function prepareSecrets(values: ProductionValues) {
  values.TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  if (!values.TELEGRAM_WEBHOOK_SECRET) {
    values.TELEGRAM_WEBHOOK_SECRET = randomBytes(32).toString('base64url');
    appendFileSync(
      '.env.production',
      `\nTELEGRAM_WEBHOOK_SECRET=${values.TELEGRAM_WEBHOOK_SECRET}\n`,
    );
  }
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(values.TELEGRAM_WEBHOOK_SECRET)) {
    throw new SetupError(
      'Webhook secret must contain 32–256 letters, digits, underscores or hyphens',
    );
  }
}

async function deploy(values: ProductionValues) {
  await run('npm', ['run', 'quality']);
  await run('npm', ['run', 'build']);
  await run('npm', ['run', 'preflight']);
  await run('npm', ['run', 'scan:publication']);
  await run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote']);
  await run('npx', ['wrangler', 'secret', 'bulk'], JSON.stringify(values));
  await run('npx', ['wrangler', 'deploy']);
}

async function verifyEndpoint(origin: string, secret: string) {
  // Verify public routing and authentication before sending Telegram to this URL.
  for (const supplied of [null, 'incorrect-webhook-secret']) {
    const response = await fetch(`${origin}/webhook`, {
      method: 'POST',
      headers: supplied ? { 'X-Telegram-Bot-Api-Secret-Token': supplied } : {},
      body: '{}',
    });
    if (response.status !== 403) {
      throw new SetupError('Webhook must reject requests without its secret');
    }
  }
  const probe = await fetch(`${origin}/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: 'null',
  });
  if (probe.status !== 400) {
    throw new SetupError('Webhook configuration check failed');
  }
}

async function configureWebhook(telegram: Api, origin: string, secret: string) {
  await telegram.setWebhook(`${origin}/webhook`, {
    secret_token: secret,
    max_connections: 1,
    allowed_updates: ['message', 'callback_query'],
  });
  const webhook = await telegram.getWebhookInfo();
  if (webhook.url !== `${origin}/webhook` || webhook.max_connections !== 1) {
    throw new SetupError('Telegram webhook verification failed');
  }
  console.log(
    `Verified webhook: ${webhook.url} (pending updates: ${webhook.pending_update_count})`,
  );
}

async function main() {
  const mode = process.argv[2];
  if (mode !== 'deploy' && mode !== 'webhook') {
    throw new SetupError('Use npm run deploy or npm run webhook:setup');
  }
  const values = loadConfiguration();
  const telegram = createTelegramApi(values.TELEGRAM_BOT_TOKEN, { timeoutSeconds: 30 });
  await verifyBot(telegram, values.TELEGRAM_BOT_USERNAME);
  prepareSecrets(values);
  if (mode === 'deploy') {
    await deploy(values);
  }
  await verifyEndpoint(values.PUBLIC_URL, values.TELEGRAM_WEBHOOK_SECRET);
  await configureWebhook(telegram, values.PUBLIC_URL, values.TELEGRAM_WEBHOOK_SECRET);
}

function setupErrorMessage(error: unknown) {
  if (error instanceof SetupError) {
    return error.message;
  }
  if (error instanceof GrammyError) {
    return `Telegram ${error.method} failed (${error.error_code})`;
  }
  if (
    error instanceof Error &&
    error.cause &&
    typeof error.cause === 'object' &&
    'code' in error.cause &&
    error.cause.code === 'ENOTFOUND'
  ) {
    return 'The custom domain is deployed, but this resolver has not refreshed DNS yet. Retry npm run webhook:setup shortly.';
  }
  return 'Production setup failed. Credentials were not printed. Check connectivity and retry.';
}

main().catch((error: unknown) => {
  console.error(setupErrorMessage(error));
  process.exitCode = 1;
});
