import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createTelegramApi } from '../../src/server/integrations/telegram/api.js';
import { type Target, type WorkerConfig, targetConfig } from './worker-config.js';
import { releaseScope, surfaceConfig } from './surfaces.js';
import { dashboardValues, runtimeValues } from './configuration.js';
import { ReleaseError, required } from './installation.js';
import { checkPreview, UnexpectedStatus } from './preview-check.js';
import { wrangler } from './artifact.js';

type Values = ReturnType<typeof runtimeValues>;
type Release = {
  target: Target;
  config: WorkerConfig;
  buildId: string;
  sha: string;
  migrations: string[];
};
export type Adapter = {
  fetcher: typeof fetch;
  pause?: (ms: number) => Promise<void>;
  command: (args: string[], live: boolean, configPath?: string) => void | Promise<void>;
  progress: (step: string) => void;
};

function cloudflare(env: NodeJS.ProcessEnv, adapter: Pick<Adapter, 'fetcher'>) {
  const account = required('CLOUDFLARE_ACCOUNT_ID', env);
  const token = required('CLOUDFLARE_API_TOKEN', env);
  if (!/^[a-f0-9]{32}$/.test(account)) {
    throw new ReleaseError('Missing Cloudflare account identity.');
  }
  return async (path: string, sql?: string, params?: string[]) => {
    const response = await adapter.fetcher(
      `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
      {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        ...(sql ? { method: 'POST', body: JSON.stringify({ sql, params }) } : {}),
      },
    );
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ReleaseError('Cloudflare request failed.');
    }
    const data = z.object({ success: z.literal(true), result: z.unknown() }).parse(body);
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
function applicationTable(name: string) {
  return name !== 'd1_migrations' && !name.startsWith('sqlite_') && !name.startsWith('_cf_');
}

type ResetMode = 'activate' | 'clear';
const generationQuery = 'SELECT generation AS name FROM preview_release WHERE id=1';

export function resetSql(
  config: WorkerConfig,
  generation: string,
  names: string[],
  prod: WorkerConfig,
  mode: ResetMode = 'activate',
) {
  const db = config.d1_databases[0];
  if (
    config.name !== `${prod.name}-preview` ||
    config.routes[0].pattern !== `preview.${prod.routes[0].pattern}` ||
    db.database_name !== `${prod.d1_databases[0].database_name}-preview` ||
    db.database_id === prod.d1_databases[0].database_id ||
    !z.uuid().safeParse(generation).success ||
    !names.includes('preview_release')
  ) {
    throw new ReleaseError('Refusing to reset an unverified preview.');
  }
  const purge = names.filter((name) => applicationTable(name) && name !== 'preview_release');
  if (
    !purge.includes('users') ||
    !purge.includes('events') ||
    purge.some((name) => !/^[a-z][a-z0-9_]*$/.test(name))
  ) {
    throw new ReleaseError('Unrecognized preview schema.');
  }
  // A turn can create a retry marker during deletion. Explicit child-first
  // ordering also respects RESTRICT constraints with FK checks enabled.
  const children = [
    'events',
    'bot_operations',
    'bot_turns',
    'bot_threads',
    'scoring_work',
    'oauth_tokens',
    'identity_approvals',
    'auth_requests',
    'browser_sessions',
  ];
  const ordered = [
    ...children.filter((name) => purge.includes(name)),
    ...purge.filter((name) => !children.includes(name) && name !== 'users'),
    'users',
  ];
  // Recheck the active generation at deletion time. Only Deploy may change it.
  const guard = mode === 'clear' ? ` WHERE (${generationQuery})='${generation}'` : '';
  const deletes = ordered.map((name) => `DELETE FROM "${name}"${guard}`);
  if (mode === 'clear') {
    return deletes.join(';');
  }
  return [
    ...deletes,
    `INSERT OR REPLACE INTO preview_release(id,generation) VALUES(1,'${generation}')`,
  ].join(';');
}
async function resetPreview(
  api: Cloudflare,
  config: WorkerConfig,
  prod: WorkerConfig,
  action: { mode: 'clear' } | { mode: 'activate'; generation: string },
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
  const generation =
    action.mode === 'activate'
      ? action.generation
      : (await readNames(api, config, generationQuery))[0];
  const current = bindings.some(
    (b) => b.name === 'PREVIEW_GENERATION' && b.type === 'plain_text' && b.text === generation,
  );
  if (!matches || !generation || !current) {
    throw new ReleaseError('Preview Worker binding or generation mismatch.');
  }
  const names = await readNames(api, config, tables);
  const result = await api(
    `d1/database/${db.database_id}/query`,
    resetSql(config, generation, names, prod, action.mode),
  );
  z.array(z.object({ success: z.literal(true) }))
    .min(1)
    .parse(result);
  const active = await readNames(api, config, generationQuery);
  if (active[0] !== generation) {
    throw new ReleaseError('Preview reset not confirmed.');
  }
}

export async function clearPreviewData(env: NodeJS.ProcessEnv, fetcher: typeof fetch) {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_JOB !== 'reset' ||
    env.GITHUB_RUN_ATTEMPT !== '1' ||
    !env.GITHUB_REPOSITORY ||
    env.GITHUB_WORKFLOW_REF !==
      `${env.GITHUB_REPOSITORY}/.github/workflows/reset-preview.yml@refs/heads/main`
  ) {
    throw new ReleaseError('Start a new Reset preview workflow on main.');
  }
  const config = targetConfig('preview', env);
  const api = cloudflare(env, { fetcher });
  await resetPreview(api, config, targetConfig('production', env), { mode: 'clear' });
}

async function verifyEndpoint(values: Values, adapter: Adapter) {
  for (const secret of [null, 'incorrect-webhook-secret', values.TELEGRAM_WEBHOOK_SECRET]) {
    const authorized = secret === values.TELEGRAM_WEBHOOK_SECRET;
    const probe = secret ? 'webhook with wrong secret' : 'webhook without secret';
    const step = authorized ? 'webhook with valid secret' : probe;
    await checkPreview(values.DEPLOY_ENV, step, adapter, async () => {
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
        throw new UnexpectedStatus('Webhook configuration check failed', response.status);
      }
    });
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
  await verifyDestination(bot, values);
  return bot;
}

async function verifyDestination(
  bot: ReturnType<typeof createTelegramApi>,
  values: Values,
  adapter?: Adapter,
) {
  const hook = adapter
    ? await checkPreview(values.DEPLOY_ENV, 'getWebhookInfo before retry', adapter, () =>
        bot.getWebhookInfo(),
      )
    : await bot.getWebhookInfo();
  if (hook.url && hook.url !== `${values.PUBLIC_URL}/webhook`) {
    throw new ReleaseError('Refusing to replace another webhook.');
  }
}

async function register(
  bot: Awaited<ReturnType<typeof verifyBot>>,
  values: Values,
  adapter: Adapter,
) {
  adapter.progress('Checking and configuring Telegram webhook');
  await verifyEndpoint(values, adapter);
  const url = `${values.PUBLIC_URL}/webhook`;
  await checkPreview(values.DEPLOY_ENV, 'setWebhook', adapter, async (attempt) => {
    if (attempt > 1) {
      await verifyDestination(bot, values, adapter);
    }
    await bot.setWebhook(url, {
      secret_token: values.TELEGRAM_WEBHOOK_SECRET,
      max_connections: 1,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: values.DEPLOY_ENV === 'preview',
    });
  });
  const result = await checkPreview(values.DEPLOY_ENV, 'getWebhookInfo', adapter, () =>
    bot.getWebhookInfo(),
  );
  if (result.url !== url || result.max_connections !== 1) {
    throw new ReleaseError('Webhook verification failed');
  }
}

async function deployBundle(
  values: Values | ReturnType<typeof dashboardValues>,
  env: NodeJS.ProcessEnv,
  adapter: Adapter,
  config?: string,
) {
  const dir = mkdtempSync(join(tmpdir(), 'daymerit-runtime-'));
  try {
    const path = join(dir, 'secrets.json');
    writeFileSync(path, JSON.stringify(values), { mode: 0o600 });
    const args = ['deploy', '--no-bundle', '--secrets-file', path];
    if (values.DEPLOY_ENV === 'preview' && !config) {
      args.push('--var', `PREVIEW_GENERATION:${required('PREVIEW_GENERATION', env)}`);
    }
    await adapter.command(args, true, config);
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

// A fresh installation can run the entire history. An existing service must
// already have the current account and session schema before normal releases.
function pendingMigrations(files: string[], applied: string[]) {
  const installed = new Set(applied);
  const pending: string[] = [];
  for (const name of files) {
    if (!installed.has(name)) {
      pending.push(name);
    } else if (pending.length) {
      throw new ReleaseError('Migration history has a gap. Check the target before publishing.');
    }
  }
  return pending;
}

async function migrateSchema(
  release: Release,
  env: NodeJS.ProcessEnv,
  api: Cloudflare,
  adapter: Adapter,
) {
  const { config, target } = release;
  const present = await readNames(api, config, tables);
  const applied = present.includes('d1_migrations')
    ? await readNames(api, config, 'SELECT name FROM d1_migrations')
    : [];
  const pending = pendingMigrations(release.migrations, applied);
  const empty = applied.length === 0 && !present.some(applicationTable);
  if (!empty && !applied.includes('0051_session_applications.sql')) {
    throw new ReleaseError('The installed schema requires a separate upgrade before publishing.');
  }
  if (target === 'production' && pending.length && env.BACKUP_READY !== 'true') {
    throw new ReleaseError('Confirm D1 recovery readiness and compatibility in GitHub Deploy.');
  }
  adapter.progress('Applying D1 migrations. A later failure may leave schema changes applied.');
  await adapter.command(['d1', 'migrations', 'apply', 'DB', '--remote'], true);
}

// Voice and Chat are independent grants. A metadata outage must not prevent
// a deployment. Never send audio or include provider response data in the log.
async function reportVoiceAccess(key: string, { fetcher, progress }: Adapter) {
  try {
    const response = await fetcher('https://api.x.ai/v1/api-key', {
      headers: { Authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      progress(`Could not verify xAI Voice access (HTTP ${response.status}).`);
      return;
    }
    const { acls } = z.object({ acls: z.array(z.string()) }).parse(await response.json());
    const voice = acls.includes('api-key:endpoint:*') || acls.includes('api-key:endpoint:voice');
    progress(
      voice
        ? 'xAI Voice endpoint permission confirmed.'
        : 'Check the xAI key. Voice endpoint permission was not listed.',
    );
  } catch {
    progress('Could not verify xAI Voice access.');
  }
}

async function publishApp(release: Release, env: NodeJS.ProcessEnv, adapter: Adapter) {
  const { target, config, buildId } = release;
  const values = runtimeValues(config, target, env);
  const api = cloudflare(env, adapter);
  adapter.progress('Checking target identity and migration prerequisites');
  const bot = await verifyBot(values, adapter);
  await checkDatabase(config, api);
  await checkQueues(config, api);
  await reportVoiceAccess(values.XAI_API_KEY, adapter);
  await migrateSchema(release, env, api, adapter);
  adapter.progress('Publishing checked assets and Worker with runtime secrets');
  await deployBundle(values, env, adapter);
  adapter.progress('Checking published version');
  await checkPreview(target, 'version', adapter, async () => {
    const response = await adapter.fetcher(`${values.PUBLIC_URL}/version.json`, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      throw new UnexpectedStatus('Version check failed', response.status);
    }
    const version: unknown = await response.json();
    if (target === 'preview' && !z.object({ buildId: z.string() }).safeParse(version).success) {
      throw new ReleaseError('Preview version check failed (invalid version format).');
    }
    z.object({ buildId: z.literal(buildId) }).parse(version);
  });
  await register(bot, values, adapter);
  if (target === 'preview') {
    adapter.progress('Validating preview Worker and D1 binding before resetting preview data');
    await resetPreview(api, config, targetConfig('production', env), {
      mode: 'activate',
      generation: required('PREVIEW_GENERATION', env),
    });
  }
  adapter.progress(`Published ${release.sha} to ${values.PUBLIC_URL} at build ${buildId}`);
}

export async function publish(release: Release, env: NodeJS.ProcessEnv, adapter: Adapter) {
  const { config, target } = release;
  const scope = releaseScope(env);
  const dashboard =
    scope === 'all' || scope === 'stats' ? dashboardValues(config, target, env) : null;
  if (scope === 'all' || scope === 'app') {
    await publishApp(release, env, adapter);
  }
  if (scope === 'all' || scope === 'site') {
    adapter.progress('Publishing the public information site');
    await adapter.command(['deploy', '--no-bundle'], true, surfaceConfig('site'));
  }
  if (dashboard) {
    if (scope === 'stats') {
      const api = cloudflare(env, adapter);
      await checkDatabase(config, api);
      const applied = await readNames(api, config, 'SELECT name FROM d1_migrations');
      if (pendingMigrations(release.migrations, applied).length) {
        throw new ReleaseError('Deploy the app schema before the dashboard.');
      }
    }
    adapter.progress('Publishing the owner dashboard');
    await deployBundle(dashboard, env, adapter, surfaceConfig('stats'));
  }
}
