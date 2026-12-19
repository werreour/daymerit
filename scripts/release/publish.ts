import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createTelegramApi } from '../../src/server/use-cases/bot/telegram-client.js';
import { type Target, type WorkerConfig, targetConfig } from './worker-config.js';
import { runtimeValues } from './configuration.js';
import { ReleaseError, required } from './installation.js';
import { artifact, wrangler } from './artifact.js';

type Values = ReturnType<typeof runtimeValues>;
type Release = { target: Target; config: WorkerConfig; buildId: string; sha: string };
export type Adapter = {
  fetcher: typeof fetch;
  command: (args: string[], live: boolean) => void | Promise<void>;
  progress: (step: string) => void;
};

function cloudflare(env: NodeJS.ProcessEnv, adapter: Adapter) {
  const account = required('CLOUDFLARE_ACCOUNT_ID', env);
  const token = required('CLOUDFLARE_API_TOKEN', env);
  if (!/^[a-f0-9]{32}$/.test(account)) {
    throw new ReleaseError('Missing Cloudflare account identity.');
  }
  return async (path: string, sql?: string) => {
    const response = await adapter.fetcher(
      `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
      {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        ...(sql ? { method: 'POST', body: JSON.stringify({ sql }) } : {}),
      },
    );
    if (!response.ok) {
      throw new ReleaseError('Cloudflare request failed.');
    }
    const data = z
      .object({ success: z.literal(true), result: z.unknown() })
      .parse(await response.json());
    return data.result;
  };
}

type Cloudflare = ReturnType<typeof cloudflare>;
async function checkDatabase(config: WorkerConfig, api: Cloudflare) {
  const db = config.d1_databases[0];
  const info = await api(`d1/database/${db.database_id}`);
  z.object({ uuid: z.literal(db.database_id), name: z.literal(db.database_name) }).parse(info);
}

async function checkQueues(config: WorkerConfig, api: Cloudflare) {
  const names = config.queues.consumers.flatMap((consumer) => [
    consumer.queue,
    consumer.dead_letter_queue,
  ]);
  const query = new URLSearchParams();
  for (const name of names) {
    query.append('name', name);
  }
  const result = await api(`queues?${query}`);
  const queues = z.array(z.object({ queue_name: z.string() })).parse(result);
  if (names.some((name) => !queues.some((queue) => queue.queue_name === name))) {
    throw new ReleaseError(
      'Missing queue or dead-letter queue. Check QUEUE_PREFIX before migrating.',
    );
  }
}

const rows = z
  .array(z.object({ success: z.literal(true), results: z.array(z.object({ name: z.string() })) }))
  .min(1);
async function readNames(api: Cloudflare, config: WorkerConfig, sql: string) {
  const result = await api(`d1/database/${config.d1_databases[0].database_id}/query`, sql);
  return rows.parse(result)[0]!.results.map((r) => r.name);
}
const tables = "SELECT name FROM sqlite_schema WHERE type='table'";
export function resetSql(
  config: WorkerConfig,
  generation: string,
  names: string[],
  prod: WorkerConfig,
) {
  const db = config.d1_databases[0];
  if (
    config.name !== `${prod.name}-preview` ||
    config.routes[0].pattern !== `preview.${prod.routes[0].pattern}` ||
    db.database_name !== `${prod.d1_databases[0].database_name}-preview` ||
    db.database_id === prod.d1_databases[0].database_id ||
    !/^[a-f0-9-]{36}$/.test(generation) ||
    !names.includes('preview_release')
  ) {
    throw new ReleaseError('Refusing to reset an unverified preview.');
  }
  const retained = ['migration_state', 'd1_migrations', 'preview_release'];
  const purge = names.filter(
    (name) => !retained.includes(name) && !name.startsWith('sqlite_') && !name.startsWith('_cf_'),
  );
  if (!purge.includes('events') || purge.some((name) => !/^[a-z][a-z0-9_]*$/.test(name))) {
    throw new ReleaseError('Unrecognized preview schema.');
  }
  // Events maintain summaries via triggers. Delete them first, and delete parents last.
  const ordered = [
    'events',
    ...purge.filter((name) => name !== 'events' && name !== 'users'),
    'users',
  ];
  return [
    'PRAGMA defer_foreign_keys=ON',
    ...ordered.map((name) => `DELETE FROM "${name}"`),
    `INSERT OR REPLACE INTO preview_release(id,generation) VALUES(1,'${generation}')`,
  ].join(';');
}
async function resetPreview(
  api: Cloudflare,
  config: WorkerConfig,
  generation: string,
  prod: WorkerConfig,
) {
  const db = config.d1_databases[0];
  await checkDatabase(config, api);
  const settings = await api(`workers/scripts/${config.name}/settings`);
  const { bindings } = z
    .object({
      bindings: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          id: z.string().optional(),
          text: z.string().optional(),
        }),
      ),
    })
    .parse(settings);
  const matches = bindings.some(
    (b) => b.name === 'DB' && b.type === 'd1' && b.id === db.database_id,
  );
  const current = bindings.some(
    (b) => b.name === 'PREVIEW_GENERATION' && b.type === 'plain_text' && b.text === generation,
  );
  if (!matches || !current) {
    throw new ReleaseError('Preview Worker binding or generation mismatch.');
  }
  const names = await readNames(api, config, tables);
  const result = await api(
    `d1/database/${db.database_id}/query`,
    resetSql(config, generation, names, prod),
  );
  z.array(z.object({ success: z.literal(true) }))
    .min(1)
    .parse(result);
  const active = await readNames(
    api,
    config,
    'SELECT generation AS name FROM preview_release WHERE id=1',
  );
  if (active[0] !== generation) {
    throw new ReleaseError('Preview reset not confirmed.');
  }
}

async function verifyEndpoint(values: Values, adapter: Adapter) {
  for (const secret of [null, 'incorrect-webhook-secret', values.TELEGRAM_WEBHOOK_SECRET]) {
    const authorized = secret === values.TELEGRAM_WEBHOOK_SECRET;
    const response = await adapter.fetcher(`${values.PUBLIC_URL}/webhook`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {}),
      },
      body: authorized ? 'null' : '{}',
    });
    if (response.status !== (authorized ? 400 : 403)) {
      throw new ReleaseError('Webhook configuration check failed');
    }
  }
}

async function verifyBot(values: Values, adapter: Adapter) {
  const bot = createTelegramApi(values.TELEGRAM_BOT_TOKEN, {
    timeoutSeconds: 30,
    fetcher: adapter.fetcher,
  });
  const me = await bot.getMe();
  if (me.username?.toLowerCase() !== values.TELEGRAM_BOT_USERNAME.toLowerCase()) {
    throw new ReleaseError('Telegram bot mismatch');
  }
  const hook = await bot.getWebhookInfo();
  if (hook.url && hook.url !== `${values.PUBLIC_URL}/webhook`) {
    throw new ReleaseError('Refusing to replace another webhook.');
  }
  return bot;
}

async function register(
  bot: Awaited<ReturnType<typeof verifyBot>>,
  values: Values,
  adapter: Adapter,
) {
  adapter.progress('Checking and configuring Telegram webhook');
  await verifyEndpoint(values, adapter);
  const url = `${values.PUBLIC_URL}/webhook`;
  await bot.setWebhook(url, {
    secret_token: values.TELEGRAM_WEBHOOK_SECRET,
    max_connections: 1,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: values.DEPLOY_ENV === 'preview',
  });
  const result = await bot.getWebhookInfo();
  if (result.url !== url || result.max_connections !== 1) {
    throw new ReleaseError('Webhook verification failed');
  }
}

async function deployBundle(values: Values, env: NodeJS.ProcessEnv, adapter: Adapter) {
  const dir = mkdtempSync(join(tmpdir(), 'daymerit-runtime-'));
  try {
    const path = join(dir, 'secrets.json');
    writeFileSync(path, JSON.stringify(values), { mode: 0o600 });
    const args = ['deploy', '--no-bundle', '--secrets-file', path];
    if (values.DEPLOY_ENV === 'preview') {
      args.push('--var', `PREVIEW_GENERATION:${required('PREVIEW_GENERATION', env)}`);
    }
    await adapter.command(args, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const liveAdapter: Adapter = {
  command: wrangler,
  fetcher: fetch,
  progress: (step) => console.log(step),
};

export async function webhook(config: WorkerConfig, env: NodeJS.ProcessEnv) {
  const values = runtimeValues(config, 'production', env);
  const bot = await verifyBot(values, liveAdapter);
  await register(bot, values, liveAdapter);
}

export async function publish(release: Release, env: NodeJS.ProcessEnv, adapter: Adapter) {
  const { target, config, buildId } = release;
  const values = runtimeValues(config, target, env);
  const api = cloudflare(env, adapter);
  adapter.progress('Checking target identity and migration prerequisites');
  const bot = await verifyBot(values, adapter);
  await checkDatabase(config, api);
  await checkQueues(config, api);
  if (target === 'production' && env.BACKUP_READY !== 'true') {
    const present = await readNames(api, config, tables);
    const applied = present.includes('d1_migrations')
      ? await readNames(api, config, 'SELECT name FROM d1_migrations')
      : [];
    const pending = readdirSync(join(artifact, 'migrations')).some(
      (file) => !applied.includes(file),
    );
    if (pending) {
      adapter.progress('Pending production migrations require backup_ready at dispatch.');
      throw new ReleaseError('Confirm D1 recovery readiness and compatibility in GitHub Deploy.');
    }
  }
  adapter.progress('Applying D1 migrations. A later failure may leave schema changes applied.');
  await adapter.command(['d1', 'migrations', 'apply', 'DB', '--remote'], true);
  adapter.progress('Publishing checked assets and Worker with runtime secrets');
  await deployBundle(values, env, adapter);
  adapter.progress('Checking published version');
  const response = await adapter.fetcher(`${values.PUBLIC_URL}/version.json`, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new ReleaseError('Version check failed');
  }
  z.object({ buildId: z.literal(buildId) }).parse(await response.json());
  await register(bot, values, adapter);
  if (target === 'preview') {
    adapter.progress('Validating preview Worker and D1 binding before resetting preview data');
    await resetPreview(
      api,
      config,
      required('PREVIEW_GENERATION', env),
      targetConfig('production', env),
    );
  }
  adapter.progress(`Published ${release.sha} to ${values.PUBLIC_URL} at build ${buildId}`);
}
