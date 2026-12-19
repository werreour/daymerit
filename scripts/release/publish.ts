import {
  conversionError,
  transitionState,
  cutoverSql,
  UpgradeInProgress,
  whenIdle,
} from './transition/cutover.js';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createTelegramApi } from '../../src/server/use-cases/bot/telegram-client.js';
import { type Target, type WorkerConfig, targetConfig } from './worker-config.js';
import { releaseScope, surfaceConfig } from './surfaces.js';
import { dashboardValues, runtimeValues } from './configuration.js';
import { ReleaseError, required } from './installation.js';
import {
  conversionSettings,
  expandSchema,
  prepareCalendarExpansion,
  prepareUpgrade,
  type UpgradeDatabase,
} from './schema-upgrade.js';
import { artifact, wrangler } from './artifact.js';

type Values = ReturnType<typeof runtimeValues>;
type Release = { target: Target; config: WorkerConfig; buildId: string; sha: string };
export type Adapter = {
  fetcher: typeof fetch;
  command: (args: string[], live: boolean, configPath?: string) => void | Promise<void>;
  progress: (step: string) => void;
};

function cloudflare(env: NodeJS.ProcessEnv, adapter: Adapter) {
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
    const failure = z
      .object({
        success: z.literal(false),
        errors: z.array(z.object({ message: z.string() })),
      })
      .safeParse(body);
    if (
      failure.success &&
      failure.data.errors.length === 1 &&
      failure.data.errors[0]?.message.includes('CHECK constraint failed: upgrade_in_progress')
    ) {
      throw new UpgradeInProgress();
    }
    if ((!response.ok || failure.success) && sql?.startsWith('CREATE TABLE check_quiescence ')) {
      throw conversionError(
        response.status,
        failure.success ? (failure.data.errors[0]?.message ?? '') : '',
      );
    }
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
  const retained = ['d1_migrations', 'preview_release'];
  const purge = names.filter(
    (name) => !retained.includes(name) && !name.startsWith('sqlite_') && !name.startsWith('_cf_'),
  );
  if (!purge.includes('events') || purge.some((name) => !/^[a-z][a-z0-9_]*$/.test(name))) {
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
  return [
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
  return { bot, id: me.id };
}

async function register(
  bot: Awaited<ReturnType<typeof verifyBot>>['bot'],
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
  const { bot } = await verifyBot(values, liveAdapter);
  await register(bot, values, liveAdapter);
}

function upgradeDatabase(api: Cloudflare, config: WorkerConfig): UpgradeDatabase {
  const path = `d1/database/${config.d1_databases[0].database_id}/query`;
  return {
    async execute(sql: string, params: string[]) {
      const result = await api(path, sql, params);
      z.array(z.object({ success: z.literal(true) }))
        .length(1)
        .parse(result);
    },
    async blocked(sql: string) {
      const flags = await readNames(api, config, `SELECT 'blocked' AS name WHERE EXISTS(${sql})`);
      return flags.length > 0;
    },
  };
}

async function prepareConversion(database: UpgradeDatabase, env: NodeJS.ProcessEnv, botId: number) {
  const oversized = await database.blocked(
    `SELECT 1 FROM user_rubrics WHERE NOT json_valid(document) OR length(CAST(document AS BLOB))>60000`,
  );
  if (oversized) {
    throw new ReleaseError(
      'Resolve invalid or oversized scoring guides (60,000 UTF-8 bytes) before conversion.',
    );
  }
  const unknown =
    await database.blocked(`SELECT 1 FROM telegram_deliveries d WHERE d.update_id<0 AND d.status='processing'
  AND NOT EXISTS(SELECT 1 FROM scoring_work WHERE update_id=d.update_id)
  AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE id IN ('discord-'||(-d.update_id),'whatsapp-'||(-d.update_id)))`);
  if (unknown) {
    throw new ReleaseError(
      'An unfinished messenger delivery has no verified provider. Resolve it before conversion.',
    );
  }
  await prepareUpgrade(database, env, String(botId));
}

async function verifyTransition(release: Release, adapter: Adapter) {
  const origin = `https://${release.config.routes[0].pattern}`;
  const response = await adapter.fetcher(`${origin}/version.json`, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || response.headers.get('X-Daymerit-Transition') !== release.sha) {
    throw new ReleaseError(
      'Verify the live transition Worker at the same revision before conversion.',
    );
  }
}

async function checkInfo(values: Values, adapter: Adapter) {
  for (const path of ['/terms', '/privacy']) {
    const page = await adapter.fetcher(`${values.INFO_URL}${path}`, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!page.ok || !page.headers.get('Content-Type')?.includes('text/html')) {
      throw new ReleaseError('Publish and verify the information site before conversion.');
    }
  }
}

async function migrateSchema(
  release: Release,
  env: NodeJS.ProcessEnv,
  api: Cloudflare,
  adapter: Adapter,
  botId: number,
) {
  const { config, target } = release;
  const present = await readNames(api, config, tables);
  const applied = present.includes('d1_migrations')
    ? await readNames(api, config, 'SELECT name FROM d1_migrations')
    : [];
  const root = join(artifact, 'migrations');
  if (
    target === 'production' &&
    env.BACKUP_READY !== 'true' &&
    readdirSync(root).some((file) => !applied.includes(file))
  ) {
    throw new ReleaseError('Confirm D1 recovery readiness and compatibility in GitHub Deploy.');
  }
  const args = ['d1', 'migrations', 'apply', 'DB', '--remote'];
  const stage = releaseScope(target, env) === 'transition';
  const previous = present.includes('users') && transitionState(applied) === 'previous';
  const database = upgradeDatabase(api, config);
  const expanded = applied.includes('0039_expand_calendar.sql');
  async function expand() {
    if (!expanded) {
      await prepareCalendarExpansion(database);
    }
    await expandSchema(config, root, async (path) => adapter.command(args, true, path));
  }
  if (stage) {
    if (!previous || env.UPGRADE_READY === 'true') {
      throw new ReleaseError(
        'Transition requires an existing pre-conversion database and upgrade_ready unchecked.',
      );
    }
    if (/^[1-9]\d*$/.test(env.STATS_ACCOUNT_ID?.trim() ?? '')) {
      adapter.progress('Set NEXT_STATS_ACCOUNT_ID before the dashboard owner conversion.');
    }
    adapter.progress('Expanding account storage without retiring existing readers');
    await expand();
    return;
  }
  if (previous) {
    if (target === 'production') {
      if (env.UPGRADE_READY !== 'true' || !expanded) {
        throw new ReleaseError(
          'Stage the transition first and verify all active consumers before conversion.',
        );
      }
      await verifyTransition(release, adapter);
      await checkInfo(runtimeValues(config, target, env), adapter);
    } else {
      adapter.progress('Expanding account storage for preview');
      await expand();
    }
    adapter.progress('Preparing account conversion');
    await prepareConversion(database, target === 'production' ? env : {}, botId);
    const path = `d1/database/${config.d1_databases[0].database_id}/query`;
    const conversion = cutoverSql(root);
    adapter.progress('Converting D1 through migration 0051');
    const results = await whenIdle(() => api(path, conversion));
    z.array(z.object({ success: z.literal(true) }))
      .min(1)
      .parse(results);
    const upgraded = await readNames(api, config, 'SELECT name FROM d1_migrations');
    if (transitionState(upgraded) !== 'current') {
      throw new ReleaseError('Conversion did not reach the expected migration.');
    }
  }
  adapter.progress('Applying D1 migrations. A later failure may leave schema changes applied.');
  await adapter.command(args, true);
}

async function publishApp(release: Release, env: NodeJS.ProcessEnv, adapter: Adapter) {
  const { target, config, buildId } = release;
  const values = runtimeValues(config, target, env);
  const api = cloudflare(env, adapter);
  adapter.progress('Checking target identity and migration prerequisites');
  const { bot, id } = await verifyBot(values, adapter);
  await checkDatabase(config, api);
  await checkQueues(config, api);
  await migrateSchema(release, env, api, adapter, id);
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
  if (releaseScope(target, env) === 'transition') {
    await verifyTransition(release, adapter);
  }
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

export async function publish(release: Release, settings: NodeJS.ProcessEnv, adapter: Adapter) {
  const { config, target } = release;
  const scope = releaseScope(target, settings);
  const env =
    target === 'production' && scope === 'all' && settings.UPGRADE_READY === 'true'
      ? conversionSettings(settings)
      : settings;
  const dashboard =
    scope === 'all' || scope === 'stats' ? dashboardValues(config, target, env) : null;
  if (scope === 'all' || scope === 'app' || scope === 'transition') {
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
      if (transitionState(applied) !== 'current') {
        throw new ReleaseError('Deploy the app schema before the dashboard.');
      }
    }
    adapter.progress('Publishing the owner dashboard');
    await deployBundle(dashboard, env, adapter, surfaceConfig('stats'));
  }
}
