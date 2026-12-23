import { surfaces, releaseScope } from '../../scripts/release/surfaces.js';
import { dashboardValues } from '../../scripts/release/configuration.js';
import { readFile } from 'node:fs/promises';
import {
  checkReleaseContext,
  ReleaseError,
  required,
  siteSettings,
} from '../../scripts/release/installation.js';
import assert from 'node:assert/strict';
import { readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { parse } from 'yaml';
import { test } from 'vitest';
import { z } from 'zod';
import {
  checkLane,
  contentsDigest,
  releaseEnvironment,
  verifyPackage,
} from '../../scripts/release/artifact.js';
import { runtimeValues } from '../../scripts/release/configuration.js';
import {
  clearPreviewData,
  publish,
  resetSql,
  type Adapter,
} from '../../scripts/release/publish.js';
import {
  checkWorkerConfig,
  targetConfig,
  validateWorkerConfig,
  type Target,
} from '../../scripts/release/worker-config.js';
import { database } from '../database.js';
import { DatabaseSync } from 'node:sqlite';

const sha = 'a'.repeat(40);
const buildId = 'f'.repeat(64);
const id = randomUUID();
const installation = {
  PUBLIC_URL: 'https://calendar.example.test',
  WORKER_NAME: 'calendar',
  DATABASE_ID: randomUUID(),
  PREVIEW_DATABASE_ID: id,
  SUPPORT_EMAIL: 'owner@example.test',
};
function credentials() {
  return {
    ...installation,
    TELEGRAM_BOT_TOKEN: 'test-token',
    TELEGRAM_BOT_USERNAME: 'example_bot',
    PRODUCTION_TELEGRAM_BOT_USERNAME: 'live_bot',
    TELEGRAM_WEBHOOK_SECRET: 's'.repeat(36),
    PASSWORD_PEPPER: 'p'.repeat(40),
    EMAIL_FROM: 'test@example.test',
    RESEND_API_KEY: 'fake-resend',
    XAI_API_KEY: 'fake-ai',
    CLOUDFLARE_API_TOKEN: 'fake-cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32),
    TELEGRAM_ADMIN_USER_ID: '101',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: '@Example.test',
    PREVIEW_GENERATION: randomUUID(),
    BACKUP_READY: 'true',
  };
}

test('production publishing requires the Deploy job even when readiness is confirmed', () => {
  const dispatch = {
    GITHUB_ACTIONS: 'true',
    GITHUB_JOB: 'publish',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'owner/fork',
    GITHUB_WORKFLOW_REF: 'owner/fork/.github/workflows/deploy.yml@refs/heads/main',
  };
  checkReleaseContext('production', 'publish', dispatch);
  checkReleaseContext('production', 'package', {});
  checkReleaseContext('production', 'dry-run', {});
  checkReleaseContext('preview', 'deploy', {});
  for (const mode of ['deploy', 'publish']) {
    assert.throws(
      () => checkReleaseContext('production', mode, { BACKUP_READY: 'true' }),
      ReleaseError,
    );
  }
  for (const override of [
    { GITHUB_JOB: 'check' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_WORKFLOW_REF: 'owner/fork/.github/workflows/deploy.yml@refs/heads/other' },
    { GITHUB_WORKFLOW_REF: 'owner/fork/.github/workflows/quality.yml@refs/heads/main' },
  ]) {
    assert.throws(
      () => checkReleaseContext('production', 'publish', { ...dispatch, ...override }),
      ReleaseError,
    );
  }
});

test('release diagnostics identify missing settings without including their contents', () => {
  assert.throws(
    () => required('PASSWORD_PEPPER', { PASSWORD_PEPPER: 'replace-private' }),
    (error: unknown) =>
      error instanceof ReleaseError && error.message === 'Missing release setting: PASSWORD_PEPPER',
  );
});

test('one Telegram admin ID is required for preview and optional in production', () => {
  for (const target of ['production', 'preview'] as const) {
    const config = targetConfig(target, installation);
    const values = runtimeValues(config, target, credentials());
    assert.equal(values.TELEGRAM_ADMIN_USER_ID, '101');
    for (const invalid of ['101,102', '0', '0101', '@admin']) {
      assert.throws(
        () => runtimeValues(config, target, { ...credentials(), TELEGRAM_ADMIN_USER_ID: invalid }),
        /TELEGRAM_ADMIN_USER_ID/,
      );
    }
    const empty = { ...credentials(), TELEGRAM_ADMIN_USER_ID: '' };
    if (target === 'preview') {
      assert.throws(() => runtimeValues(config, target, empty), /TELEGRAM_ADMIN_USER_ID/);
    } else {
      assert.equal(runtimeValues(config, target, empty).TELEGRAM_ADMIN_USER_ID, undefined);
    }
  }
});

test('stats accept one Daymerit account ID only in production', () => {
  const values = (id?: string, target: 'production' | 'preview' = 'production') =>
    runtimeValues(targetConfig(target, installation), target, {
      ...credentials(),
      STATS_ACCOUNT_ID: id,
    });
  assert.equal(values().STATS_ACCOUNT_ID, 'disabled');
  assert.equal(
    dashboardValues(targetConfig('production', installation), 'production', {
      ...credentials(),
      STATS_ACCOUNT_ID: '',
    }).PASSWORD_PEPPER,
    'disabled',
  );
  const account = 'acct_37da34bb-b580-4779-af12-ac2e9909094c';
  assert.equal(values(account).STATS_ACCOUNT_ID, 'disabled');
  assert.equal(values(account).COLLECT_USAGE, 'true');
  assert.equal(values(account, 'preview').COLLECT_USAGE, 'true');
  for (const invalid of ['102', '101,102', '0', '0101', '@admin', 'acct_', 'acct_fake', '*']) {
    assert.throws(() => values(invalid), /STATS_ACCOUNT_ID/);
  }
});

test('analytics credentials stay specific to the production runtime', () => {
  const env = {
    ...credentials(),
    STATS_ACCOUNT_ID: 'acct_37da34bb-b580-4779-af12-ac2e9909094c',
    CF_ANALYTICS_API_TOKEN: 'analytics-only',
  };
  const values = (target: 'production' | 'preview') =>
    runtimeValues(targetConfig(target, installation), target, env);
  const production = dashboardValues(targetConfig('production', installation), 'production', env);
  assert.equal(Reflect.get(values('production'), 'CF_ANALYTICS_API_TOKEN'), 'disabled');
  assert.equal(Reflect.has(production, 'TELEGRAM_BOT_TOKEN'), false);
  assert.equal(Reflect.get(production, 'CF_ANALYTICS_API_TOKEN'), env.CF_ANALYTICS_API_TOKEN);
  assert.equal(Reflect.get(production, 'CF_ANALYTICS_WORKER'), installation.WORKER_NAME);
  assert.equal(Reflect.get(production, 'CF_ANALYTICS_DATABASE_ID'), installation.DATABASE_ID);
  assert.equal(Reflect.get(values('preview'), 'CF_ANALYTICS_API_TOKEN'), undefined);
  assert.doesNotMatch(
    JSON.stringify(siteSettings(env, 'production', env.PUBLIC_URL)),
    /analytics-only/,
  );
  env.CF_ANALYTICS_API_TOKEN = '';
  assert.equal(Reflect.get(values('production'), 'CF_ANALYTICS_API_TOKEN'), 'disabled');
  env.CF_ANALYTICS_API_TOKEN = env.CLOUDFLARE_API_TOKEN;
  assert.throws(
    () => dashboardValues(targetConfig('production', installation), 'production', env),
    /dedicated read-only/,
  );
});

test('a fork supplies its own identities without editing the Wrangler template', () => {
  const prod = targetConfig('production', installation);
  const preview = targetConfig('preview', installation);
  assert.equal(prod.name, 'calendar');
  assert.equal(prod.d1_databases[0].database_name, prod.name);
  assert.equal(prod.d1_databases[0].database_id, installation.DATABASE_ID);
  assert.equal(preview.d1_databases[0].database_id, id);
  assert.equal(preview.d1_databases[0].database_name, 'calendar-preview');
  assert.equal(preview.routes[0].pattern, 'preview.calendar.example.test');
  assert.throws(
    () =>
      targetConfig('preview', {
        ...installation,
        PUBLIC_URL: 'https://preview.calendar.example.test',
      }),
    /production origin/,
  );
  assert.equal(
    runtimeValues(preview, 'preview', credentials()).PUBLIC_URL,
    'https://preview.calendar.example.test',
  );
  assert.deepEqual(
    preview.queues.consumers.map((c) => c.dead_letter_queue),
    ['calendar-preview-scoring-dead', 'calendar-preview-mail-dead'],
  );
  const existing = targetConfig('production', {
    ...installation,
    QUEUE_PREFIX: 'legacy',
    DATABASE_NAME: 'existing-db',
  });
  assert.equal(existing.queues.producers[0]?.queue, 'legacy-scoring');
  assert.equal(existing.d1_databases[0].database_name, 'existing-db');
  for (const field of ['WORKER_NAME', 'PUBLIC_URL', 'DATABASE_ID']) {
    assert.throws(
      () => targetConfig('production', { ...installation, [field]: '' }),
      new RegExp(field),
    );
  }
  for (const url of [
    'http://example.test',
    'https://example.test/path',
    'https://user@example.test',
    'https://example.test:123',
  ]) {
    assert.throws(
      () => targetConfig('production', { ...installation, PUBLIC_URL: url }),
      /PUBLIC_URL/,
    );
  }
  for (const field of ['EMAIL_FROM', 'RESEND_API_KEY']) {
    assert.throws(
      () => runtimeValues(prod, 'production', { ...credentials(), [field]: '' }),
      new RegExp(field),
    );
  }
  assert.throws(
    () => runtimeValues(prod, 'production', { ...credentials(), EMAIL_FROM: 'invalid' }),
    /EMAIL_FROM/,
  );
});

test('public settings are validated and preview never inherits the production shortcut', () => {
  const env = {
    ...installation,
    APPLE_SHORTCUT_URL: `https://www.icloud.com/shortcuts/${'a'.repeat(32)}`,
    DOCS_SITE_URL: 'https://docs.example.test',
  };
  const prod = siteSettings(env, 'production', env.PUBLIC_URL);
  assert.equal(prod.APPLE_SHORTCUT_URL, env.APPLE_SHORTCUT_URL);
  assert.equal(prod.DOCS_SITE_URL, env.DOCS_SITE_URL);
  assert.equal(
    siteSettings(env, 'preview', 'https://preview.calendar.example.test').APPLE_SHORTCUT_URL,
    '',
  );
  const previewOrigin = 'https://preview.calendar.example.test';
  const previewTemplate = `https://www.icloud.com/shortcuts/${'b'.repeat(32)}`;
  assert.equal(
    siteSettings({ ...env, PREVIEW_APPLE_SHORTCUT_URL: previewTemplate }, 'preview', previewOrigin)
      .APPLE_SHORTCUT_URL,
    previewTemplate,
  );
  assert.throws(
    () =>
      siteSettings(
        { ...env, PREVIEW_APPLE_SHORTCUT_URL: env.APPLE_SHORTCUT_URL },
        'preview',
        previewOrigin,
      ),
    /cannot reuse/,
  );
  for (const field of ['SUPPORT_EMAIL', 'APPLE_SHORTCUT_URL', 'DOCS_SITE_URL']) {
    assert.throws(
      () => siteSettings({ ...env, [field]: 'invalid' }, 'production', env.PUBLIC_URL),
      new RegExp(field),
    );
  }
});

test('invalid bindings, paths, cron, queues, migrations and resource aliases fail preflight', () => {
  const config = checkWorkerConfig();
  const origin = `https://${config.routes[0].pattern}`;
  for (const [key, replace] of [
    ['ASSETS', 'FILES'],
    ['./dist', './other'],
    ['"DB"', '"TEST"'],
    ['"migrations"', '"archive"'],
    ['"MAIL_QUEUE"', '"JOBS"'],
    ['0 3 * * *', '0 4 * * *'],
    ['"max_retries":20', '"max_retries":1'],
  ] as const) {
    const changed: unknown = JSON.parse(JSON.stringify(config).replace(key, replace));
    assert.throws(() => validateWorkerConfig(changed, origin));
  }
  assert.throws(() =>
    targetConfig('preview', { ...installation, PREVIEW_DATABASE_ID: installation.DATABASE_ID }),
  );
  assert.throws(
    () => targetConfig('preview', { ...installation, PREVIEW_DATABASE_ID: '' }),
    /PREVIEW_DATABASE_ID/,
  );
  const preview = targetConfig('preview', installation);
  assert.throws(() =>
    runtimeValues(preview, 'preview', { ...credentials(), TELEGRAM_BOT_USERNAME: 'LIVE_bot' }),
  );
  const env = credentials();
  const child = releaseEnvironment(env);
  for (const key of Object.keys(env)) {
    assert.ok(!(key in child));
  }
});

test('release manifest binds checked public bytes, Worker, migrations, target and source', async () => {
  const root = mkdtempSync(join(tmpdir(), 'release-artifact-'));
  const config = targetConfig('production', installation);
  const site = siteSettings(installation, 'production', installation.PUBLIC_URL);
  try {
    for (const dir of ['dist', 'migrations', 'server', 'site/dist', 'stats/dist']) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    for (const path of [
      'site/worker.mjs',
      'site/dist/index.html',
      'site/dist/terms.html',
      'site/dist/privacy.html',
      'site/dist/landing.js',
      'stats/worker.mjs',
      'stats/dist/index.html',
      'stats/dist/stats.js',
      'dist/index.html',
      'dist/sw.js',
      'dist/app.js',
      'server/worker.mjs',
      `server/${sha}-index_bg.wasm`,
      `server/${sha}-calendar-cjk.ttf`,
      `server/${sha}-onest-latin-wght-normal.woff2`,
      `server/${sha}-onest-latin-ext-wght-normal.woff2`,
      `server/${sha}-onest-cyrillic-wght-normal.woff2`,
      'migrations/0001_events.sql',
    ]) {
      writeFileSync(join(root, path), 'checked');
    }
    writeFileSync(join(root, 'dist/version.json'), JSON.stringify({ buildId }));
    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({
        sha,
        target: 'production',
        buildId,
        config,
        site,
        workers: surfaces(config, site),
        scope: releaseScope(process.env),
      }),
    );
    const digest = await contentsDigest(root);
    const verified = await verifyPackage(root, sha, 'production', config, digest, site);
    assert.equal(verified.buildId, buildId);
    assert.deepEqual(verified.migrations, ['0001_events.sql']);
    await assert.rejects(() =>
      verifyPackage(root, sha, 'preview', targetConfig('preview', installation), digest, site),
    );
    await assert.rejects(() =>
      verifyPackage(root, 'b'.repeat(40), 'production', config, digest, site),
    );
    await assert.rejects(() =>
      verifyPackage(root, sha, 'production', config, digest, {
        ...site,
        SUPPORT_EMAIL: 'changed@example.test',
      }),
    );
    const wasm = join(root, `server/${sha}-index_bg.wasm`);
    rmSync(wasm);
    const incomplete = await contentsDigest(root);
    await assert.rejects(
      () => verifyPackage(root, sha, 'production', config, incomplete, site),
      /Worker module/,
    );
    writeFileSync(wasm, 'checked');
    writeFileSync(join(root, 'dist/app.js'), 'replaced');
    await assert.rejects(() => verifyPackage(root, sha, 'production', config, digest, site));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function installedDatabase() {
  const { sqlite } = database();
  sqlite.exec(`CREATE TABLE d1_migrations(name TEXT);INSERT INTO d1_migrations VALUES('sentinel');
    INSERT INTO users(id) VALUES('sample');
    INSERT INTO request_limits VALUES('quota',1,10);
    INSERT INTO preview_release VALUES(1,'old');`);
  const record = sqlite.prepare('INSERT INTO d1_migrations VALUES(?)');
  for (const name of readdirSync('migrations').filter((file) => file.endsWith('.sql'))) {
    record.run(name);
  }
  return sqlite;
}

function simulate(target: Target, fault = '', scope = 'all', sqlite = installedDatabase()) {
  const config = targetConfig(target, installation);
  const env = { ...credentials(), DEPLOY_SCOPE: scope };
  const db = config.d1_databases[0];
  const steps: string[] = [];
  const notices: string[] = [];
  const files: string[] = [];
  let hook = '';
  const delays: number[] = [];
  const adapter: Adapter = {
    pause: async (ms) => {
      delays.push(ms);
    },
    fetcher: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.href === 'https://api.x.ai/v1/api-key') {
        assert.equal(init?.redirect, 'error');
        assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${env.XAI_API_KEY}`);
        if (fault === 'metadata') {
          throw Error('private response');
        }
        const acls = ['api-key:endpoint:chat'];
        if (fault !== 'chat-only') {
          acls.push('api-key:endpoint:voice');
        }
        return Response.json({ acls, name: 'private response' });
      }
      if (url.hostname === 'api.telegram.org') {
        const method = url.pathname.split('/').at(-1);
        if (method === 'getMe') {
          return Response.json({ ok: true, result: { username: env.TELEGRAM_BOT_USERNAME } });
        }
        if (method === 'getWebhookInfo') {
          return Response.json({ ok: true, result: { url: hook, max_connections: 1 } });
        }
        assert.equal(method, 'setWebhook');
        const options = z
          .object({ url: z.string(), drop_pending_updates: z.boolean() })
          .parse(JSON.parse(z.string().parse(init?.body)));
        hook = options.url;
        assert.equal(options.drop_pending_updates, target === 'preview');
        steps.push('registered');
        return Response.json({ ok: true, result: true });
      }
      if (url.hostname === 'api.cloudflare.com') {
        const reply = (result: unknown) => Response.json({ success: true, result });
        if (url.pathname.endsWith('/queues')) {
          const names = config.queues.consumers.flatMap((c) => [c.queue, c.dead_letter_queue]);
          assert.deepEqual(url.searchParams.getAll('name').sort(), names.sort());
          return reply(
            names
              .filter((name) => fault !== 'queue' || !name.endsWith('-mail-dead'))
              .map((name) => ({ queue_name: name })),
          );
        }
        if (url.pathname.endsWith(`/d1/database/${db.database_id}`)) {
          return reply({
            name: db.database_name,
            uuid: fault === 'identity' ? randomUUID() : db.database_id,
          });
        }
        if (url.pathname.endsWith(`/workers/scripts/${config.name}/settings`)) {
          return reply({
            bindings: [
              { name: 'DB', id: fault === 'binding' ? randomUUID() : db.database_id, type: 'd1' },
              {
                name: 'PREVIEW_GENERATION',
                text: fault === 'stale' ? 'old' : env.PREVIEW_GENERATION,
                type: 'plain_text',
              },
            ],
          });
        }
        assert.ok(url.pathname.endsWith(`/d1/database/${db.database_id}/query`));
        const { sql } = z
          .object({ sql: z.string() })
          .parse(JSON.parse(z.string().parse(init?.body)));
        if (sql.startsWith('SELECT')) {
          return reply([{ success: true, results: sqlite.prepare(sql).all() }]);
        }
        if (fault === 'concurrent') {
          sqlite.exec("UPDATE preview_release SET generation='other'");
        }
        steps.push('reset');
        sqlite.exec(`BEGIN;${sql};COMMIT;`);
        return reply([{ success: true }]);
      }
      assert.equal(url.hostname, config.routes[0].pattern);
      if (url.pathname === '/version.json') {
        return Response.json({ buildId: fault === 'version' ? 'previous' : buildId });
      }
      assert.equal(url.pathname, '/webhook');
      return new Response(null, { status: init?.body === 'null' ? 400 : 403 });
    },
    command: async (args, live, fileName) => {
      assert.equal(live, true);
      if (fileName === 'release-site.json') {
        assert.deepEqual(args, ['deploy', '--no-bundle']);
        steps.push('site');
        return;
      }
      const admin = fileName === 'release-stats.json';
      steps.push(admin ? 'stats' : args[0]!);
      if (args[0] === 'deploy') {
        assert.equal(args[1], '--no-bundle');
        const file = args[3]!;
        files.push(file);
        assert.deepEqual(
          JSON.parse(await readFile(file, 'utf8')),
          admin ? dashboardValues(config, target, env) : runtimeValues(config, target, env),
        );
      }
      if (args[0] === fault) {
        throw Error('remote failure');
      }
    },
    progress: (message) => {
      notices.push(message);
      for (const secret of [
        env.XAI_API_KEY,
        'private response',
        env.TELEGRAM_BOT_TOKEN,
        env.PASSWORD_PEPPER,
        env.CLOUDFLARE_API_TOKEN,
      ]) {
        assert.ok(!message.includes(secret));
      }
    },
  };
  const migrations = readdirSync('migrations')
    .filter((name) => name.endsWith('.sql'))
    .sort();
  return {
    migrations,
    env,
    fetcher: adapter.fetcher,
    adapter,
    delays,
    run: () =>
      publish(
        {
          config,
          sha,
          target,
          buildId,
          migrations,
        },
        env,
        adapter,
      ),
    sqlite,
    steps,
    notices,
    files,
  };
}

test.for([
  ['', 'xAI Voice endpoint permission confirmed.'],
  ['chat-only', 'Check the xAI key. Voice endpoint permission was not listed.'],
  ['metadata', 'Could not verify xAI Voice access.'],
] as const)(
  'reports xAI voice access without blocking deployment (%s)',
  async ([fault, notice], { onTestFinished }) => {
    const { run, notices, sqlite, steps } = simulate('production', fault, 'app');
    onTestFinished(() => sqlite.close());
    await run();
    assert.ok(notices.includes(notice));
    assert.deepEqual(steps, ['d1', 'deploy', 'registered']);
  },
);

test.each(['app', 'stats'])(
  'a gap in the applied migrations stops the %s release before writes',
  async (scope) => {
    const { run, steps, sqlite } = simulate('production', '', scope);
    try {
      sqlite.exec("DELETE FROM d1_migrations WHERE name LIKE '0049_%'");
      await assert.rejects(run(), /history has a gap/);
      assert.deepEqual(steps, []);
    } finally {
      sqlite.close();
    }
  },
);

test.for([
  'CREATE TABLE events(id TEXT PRIMARY KEY)',
  "CREATE TABLE d1_migrations(name TEXT);INSERT INTO d1_migrations VALUES('0001_events.sql')",
])(
  'a pre-account installation is not an empty database (%s)',
  async (schema, { onTestFinished }) => {
    const sqlite = new DatabaseSync(':memory:');
    onTestFinished(() => sqlite.close());
    sqlite.exec(schema);
    const { run, steps } = simulate('production', '', 'app', sqlite);
    await assert.rejects(run(), /separate upgrade/);
    assert.deepEqual(steps, []);
  },
);

test.for(['fresh', 'forward'])(
  'a %s migration requires confirmed recovery readiness',
  async (kind, { onTestFinished }) => {
    const sqlite = kind === 'fresh' ? new DatabaseSync(':memory:') : installedDatabase();
    onTestFinished(() => sqlite.close());
    const { run, steps, env, migrations } = simulate('production', '', 'app', sqlite);
    if (kind === 'fresh') {
      sqlite.exec(
        'CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT); CREATE TABLE _cf_KV(key TEXT)',
      );
    } else {
      migrations.push('9999_next.sql');
    }
    env.BACKUP_READY = 'false';
    await assert.rejects(run(), /recovery readiness/);
    assert.deepEqual(steps, []);
    env.BACKUP_READY = 'true';
    await run();
    assert.deepEqual(steps, ['d1', 'deploy', 'registered']);
  },
);

test('an installed legacy schema cannot be migrated by an ordinary release', async () => {
  const { run, steps, sqlite } = simulate('production');
  try {
    sqlite.exec("DELETE FROM d1_migrations WHERE name >= '0040'");
    await assert.rejects(run(), /separate upgrade/);
    assert.deepEqual(steps, []);
  } finally {
    sqlite.close();
  }
});

test.each(['production', 'preview'] as const)('isolated %s deployment dry run', async (target) => {
  const { run, steps, files, sqlite } = simulate(target);
  try {
    await run();
    const preview = target === 'preview';
    assert.deepEqual(
      steps,
      preview
        ? ['d1', 'deploy', 'registered', 'reset', 'site', 'stats']
        : ['d1', 'deploy', 'registered', 'site', 'stats'],
    );
    for (const name of ['users', 'request_limits']) {
      assert.equal(sqlite.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.n, preview ? 0 : 1);
    }
    assert.equal(sqlite.prepare('SELECT name FROM d1_migrations').get()?.name, 'sentinel');
    assert.throws(() =>
      resetSql(
        targetConfig('production', installation),
        randomUUID(),
        ['preview_release', 'events'],
        targetConfig('production', installation),
      ),
    );
    assert.equal(existsSync(files[0]!), false);
  } finally {
    sqlite.close();
  }
});

test.each(['site', 'stats'])(
  'standalone %s deployment leaves the app and data alone',
  async (scope) => {
    const { run, steps, sqlite, files } = simulate('production', '', scope);
    try {
      await run();
      assert.deepEqual(steps, [scope]);
      assert.ok(files.every((path) => !existsSync(path)));
    } finally {
      sqlite.close();
    }
  },
);

test('standalone preview dashboard uses preview D1, bot and hostname without resetting the app', async () => {
  const { run, steps, sqlite } = simulate('preview', '', 'stats');
  try {
    await run();
    assert.deepEqual(steps, ['stats']);
    assert.equal(sqlite.prepare('SELECT generation FROM preview_release').get()?.generation, 'old');
  } finally {
    sqlite.close();
  }
  const config = targetConfig('preview', installation);
  const origin = `https://${config.routes[0].pattern}`;
  const site = siteSettings(installation, 'preview', origin);
  const { stats, site: info } = surfaces(config, site);
  assert.equal(info.ratelimits[0].namespace_id, '3021');
  assert.deepEqual(
    stats.ratelimits.map((rule) => rule.namespace_id),
    ['3011', '3012', '3013'],
  );
  assert.equal(stats.name, 'calendar-preview-stats');
  assert.equal(stats.routes[0]?.pattern, 'stats.preview.calendar.example.test');
  assert.equal(stats.d1_databases[0]?.database_id, installation.PREVIEW_DATABASE_ID);
  const env = { ...credentials(), STATS_ACCOUNT_ID: '444', CF_ANALYTICS_API_TOKEN: 'live' };
  const values = dashboardValues(config, 'preview', env);
  assert.equal(values.DEPLOY_ENV, 'preview');
  assert.equal(values.STATS_ACCOUNT_ID, 'disabled');
  assert.equal(Reflect.get(values, 'TELEGRAM_ADMIN_USER_ID'), env.TELEGRAM_ADMIN_USER_ID);
  assert.equal(Reflect.get(values, 'CF_ANALYTICS_API_TOKEN'), 'disabled');
  assert.throws(() => dashboardValues(config, 'preview', { ...env, TELEGRAM_ADMIN_USER_ID: '' }));
  assert.throws(() =>
    dashboardValues(config, 'preview', {
      ...env,
      TELEGRAM_BOT_USERNAME: env.PRODUCTION_TELEGRAM_BOT_USERNAME,
    }),
  );
});

test('public information has no D1 binding and dashboard uses the app database on a distinct host', () => {
  const config = targetConfig('production', installation);
  const origins = siteSettings(installation, 'production', installation.PUBLIC_URL);
  const { site, stats } = surfaces(config, origins);
  assert.ok(!('d1_databases' in site));
  assert.equal(site.services[0]?.service, config.name);
  assert.equal(stats.assets.run_worker_first, true);
  assert.equal(site.ratelimits[0].name, 'RL_SITE_METRICS');
  assert.equal(site.ratelimits[0].namespace_id, '2021');
  assert.deepEqual(
    stats.ratelimits.map((rule) => rule.namespace_id),
    ['2011', '2012', '2013'],
  );
  assert.equal(stats.d1_databases[0]?.database_id, config.d1_databases[0].database_id);
  assert.notEqual(stats.routes[0]?.pattern, site.routes[0]?.pattern);
  assert.equal(releaseScope({ DEPLOY_SCOPE: 'stats' }), 'stats');
  assert.throws(() => releaseScope({ DEPLOY_SCOPE: 'unknown' }));
  for (const field of ['STATS_URL', 'PREVIEW_STATS_URL', 'INFO_URL', 'PREVIEW_INFO_URL']) {
    assert.throws(() =>
      siteSettings(
        { ...installation, [field]: installation.PUBLIC_URL },
        'production',
        installation.PUBLIC_URL,
      ),
    );
  }
});
test.for([
  ['preview', '/version.json', /version attempt 3 failed .*build ID mismatch/],
  ['preview', '/webhook', /webhook without secret attempt 3 failed .*HTTP 503/],
  ['production', '/version.json', /buildId/],
  ['production', '/webhook', /Webhook configuration check failed/],
] as const)(
  'limits repeated checks for %s %s',
  async ([target, path, pattern], { onTestFinished }) => {
    const { adapter, fetcher, run, steps, delays, sqlite } = simulate(target, '', 'app');
    onTestFinished(() => sqlite.close());
    let calls = 0;
    adapter.fetcher = async (input, init) => {
      if (new URL(input instanceof Request ? input.url : input).pathname !== path) {
        return fetcher(input, init);
      }
      calls++;
      return path === '/version.json'
        ? Response.json({ buildId: 'previous' })
        : new Response(null, { status: 503 });
    };
    await assert.rejects(run, pattern);
    assert.equal(calls, target === 'preview' ? 3 : 1);
    assert.deepEqual(delays, target === 'preview' ? [2000, 6000] : []);
    assert.deepEqual(steps, ['d1', 'deploy']);
  },
);

test('preview retries only the affected checks before activating once', async ({
  onTestFinished,
}) => {
  const { adapter, fetcher, run, steps, notices, delays, sqlite } = simulate('preview', '', 'app');
  onTestFinished(() => sqlite.close());
  let stale = true;
  let probe = true;
  let writes = 0;
  let reads = 0;
  adapter.fetcher = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : input).pathname;
    if (path === '/version.json' && stale) {
      stale = false;
      return Response.json({ buildId: 'previous' });
    }
    if (path === '/webhook' && probe) {
      probe = false;
      return new Response('private response', { status: 503 });
    }
    if (path.endsWith('/setWebhook') && ++writes === 1) {
      return Response.json({
        ok: false,
        error_code: 429,
        description: 'private response',
        parameters: { retry_after: 9 },
      });
    }
    if (path.endsWith('/getWebhookInfo') && writes === 2 && ++reads === 1) {
      throw new Error("Request to 'getWebhookInfo' timed out after 30 seconds");
    }
    return fetcher(input, init);
  };
  await run();
  assert.deepEqual(delays, [2000, 2000, 9000, 2000]);
  assert.equal(writes, 2);
  assert.equal(reads, 2);
  assert.deepEqual(steps, ['d1', 'deploy', 'registered', 'reset']);
  assert.match(notices.join(' '), /build ID mismatch.*HTTP 503.*Telegram 429.*timeout/);
});

test.for([
  ['preview', 'changed', /Refusing to replace another webhook/],
  ['preview', 'blocked', /setWebhook attempt 1 failed .*Telegram 403/],
  ['preview', 'unknown', /setWebhook attempt 1 failed .*transport error/],
  ['preview', 'long', /setWebhook attempt 1 failed .*Telegram 429/],
  ['preview', 'dns', /setWebhook attempt 3 failed .*Telegram 400 DNS failure/],
  ['production', 'dns', /Failed to resolve host/],
] as const)(
  'registration failure for %s (%s) preserves the activation gate',
  async ([target, fault, pattern], { onTestFinished }) => {
    const { adapter, fetcher, run, delays, steps, sqlite } = simulate(target, '', 'app');
    onTestFinished(() => sqlite.close());
    let writes = 0;
    adapter.fetcher = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      if (path.endsWith('/getWebhookInfo') && writes && fault === 'changed') {
        return Response.json({ ok: true, result: { url: 'https://other.example.test/webhook' } });
      }
      if (!path.endsWith('/setWebhook')) {
        return fetcher(input, init);
      }
      writes++;
      if (fault === 'unknown') {
        throw new TypeError('private response');
      }
      if (fault === 'long') {
        return Response.json({
          ok: false,
          error_code: 429,
          description: 'private response',
          parameters: { retry_after: 31 },
        });
      }
      return Response.json({
        ok: false,
        error_code: fault === 'blocked' ? 403 : 400,
        description: 'Failed to resolve host private response',
      });
    };
    await assert.rejects(run, (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, pattern);
      if (target === 'preview') {
        assert.ok(error instanceof ReleaseError);
        assert.doesNotMatch(error.message, /private response/);
      }
      return true;
    });
    const persistent = target === 'preview' && fault === 'dns';
    assert.equal(writes, persistent ? 3 : 1);
    const firstRetry = fault === 'changed' ? [2000] : [];
    assert.deepEqual(delays, persistent ? [2000, 6000] : firstRetry);
    assert.deepEqual(steps, ['d1', 'deploy']);
  },
);

test.each(['identity', 'queue', 'd1', 'deploy', 'version', 'stale'])(
  'failure in %s stops without repeating migrations, uploading again or resetting preview',
  async (fault) => {
    const { run, steps, files, sqlite } = simulate('preview', fault);
    try {
      await assert.rejects(run);
      assert.equal(steps.includes('reset'), false);
      assert.equal(steps.length, new Set(steps).size);
      assert.equal(
        sqlite.prepare('SELECT generation FROM preview_release').get()?.generation,
        'old',
      );
      assert.equal(
        files.some((file) => existsSync(file)),
        false,
      );
      if (fault === 'identity' || fault === 'queue') {
        assert.deepEqual(steps, []);
      }
    } finally {
      sqlite.close();
    }
  },
);

const resetDispatch = {
  GITHUB_ACTIONS: 'true',
  GITHUB_JOB: 'reset',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'owner/fork',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_WORKFLOW_REF: 'owner/fork/.github/workflows/reset-preview.yml@refs/heads/main',
};

test('a data-only reset requires a fresh dispatch on main and an isolated preview', async () => {
  for (const override of [
    { GITHUB_JOB: 'publish' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_WORKFLOW_REF: 'owner/fork/.github/workflows/reset-preview.yml@refs/heads/test' },
    { PREVIEW_DATABASE_ID: installation.DATABASE_ID },
  ]) {
    await assert.rejects(
      () =>
        clearPreviewData({ ...credentials(), ...resetDispatch, ...override }, async () => {
          throw Error('Unexpected request');
        }),
      ReleaseError,
    );
  }
});

test.each(['', 'identity', 'binding', 'stale', 'inactive', 'schema', 'concurrent'])(
  'data-only preview reset checks live bindings and preserves the generation (%s)',
  async (fault) => {
    const { env, fetcher, steps, sqlite } = simulate('preview', fault);
    try {
      sqlite.prepare('UPDATE preview_release SET generation=?').run(env.PREVIEW_GENERATION);
      sqlite.exec('CREATE TABLE campaign_sample(id TEXT); INSERT INTO campaign_sample VALUES(1)');
      if (fault === 'inactive') {
        sqlite.exec('DELETE FROM preview_release');
      }
      if (fault === 'schema') {
        sqlite.exec('CREATE TABLE "invalid-table"(id TEXT)');
      }
      const run = () =>
        clearPreviewData(
          {
            ...installation,
            ...resetDispatch,
            CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
            CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
          },
          fetcher,
        );
      if (fault) {
        const expected =
          fault === 'identity'
            ? z.ZodError
            : fault === 'schema'
              ? /Unrecognized preview schema/
              : fault === 'concurrent'
                ? /reset not confirmed/
                : /binding or generation mismatch/;
        await assert.rejects(run, expected);
        assert.deepEqual(steps, fault === 'concurrent' ? ['reset'] : []);
      } else {
        await run();
        assert.deepEqual(steps, ['reset']);
      }
      for (const table of ['users', 'request_limits', 'campaign_sample']) {
        assert.equal(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, fault ? 1 : 0);
      }
      assert.equal(sqlite.prepare('SELECT name FROM d1_migrations').get()?.name, 'sentinel');
      const marker = sqlite.prepare('SELECT generation FROM preview_release').get()?.generation;
      assert.equal(
        marker,
        fault === 'inactive'
          ? undefined
          : fault === 'concurrent'
            ? 'other'
            : env.PREVIEW_GENERATION,
      );
    } finally {
      sqlite.close();
    }
  },
);

const job = z.object({
  steps: z.array(
    z.object({
      run: z.string().optional(),
      with: z.object({ script: z.string().optional() }).optional(),
      env: z.record(z.string(), z.string()).optional(),
    }),
  ),
});
const workflow = z
  .object({
    env: z.record(z.string(), z.string()),
    on: z.record(z.string(), z.unknown()),
    jobs: z.object({
      target: job,
      bundle: job,
      check: job.extend({
        needs: z.array(z.string()),
        strategy: z.object({
          'fail-fast': z.boolean(),
          matrix: z.object({ lane: z.array(checkLane) }),
        }),
      }),
      publish: job.extend({ needs: z.array(z.string()), environment: z.string(), if: z.string() }),
    }),
  })
  .parse(parse(await readFile('.github/workflows/deploy.yml', 'utf8')));

test('the release workflow exposes the documented public installation settings to all jobs', async () => {
  const example = await readFile('.env.production.example', 'utf8');
  for (const name of [
    'WORKER_NAME',
    'DATABASE_NAME',
    'DATABASE_ID',
    'PREVIEW_DATABASE_ID',
    'QUEUE_PREFIX',
    'PUBLIC_URL',
    'INFO_URL',
    'PREVIEW_INFO_URL',
    'STATS_URL',
    'PREVIEW_STATS_URL',
    'COLLECT_USAGE',
    'SUPPORT_EMAIL',
    'DOCS_SITE_URL',
    'APPLE_SHORTCUT_URL',
    'PREVIEW_APPLE_SHORTCUT_URL',
  ]) {
    assert.equal(workflow.env[name], `\${{ vars.${name} }}`);
    assert.ok(example.split('\n').includes(`${name}=`));
  }
  assert.equal(JSON.stringify(workflow.env).includes('secrets.'), false);
});

test('one owner dispatch pins a repository branch before checks and isolates deployment credentials', async () => {
  const { target, bundle, check, publish } = workflow.jobs;
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(check.needs, ['target', 'bundle']);
  assert.deepEqual(check.strategy.matrix.lane, checkLane.options);
  assert.equal(check.strategy['fail-fast'], false);
  assert.deepEqual(publish.needs, ['target', 'bundle', 'check']);
  assert.equal(publish.environment, '${{ inputs.target }}');
  assert.equal(JSON.stringify([target, bundle, check]).includes('secrets.'), false);
  assert.equal(publish.steps.filter((step) => JSON.stringify(step).includes('secrets.')).length, 1);
  const script = target.steps[0]!.with!.script!;
  const outputs = new Map<string, string>();
  const gate = async (actor: string, ref: string, branch: string, previous: string) => {
    const github = {
      rest: {
        git: { getRef: () => ({ data: { ref: 'refs/heads/candidate', object: { sha } } }) },
        repos: { listDeployments: () => ({ data: previous ? [{ sha: previous }] : [] }) },
      },
    };
    const context = {
      eventName: 'workflow_dispatch',
      repo: { owner: 'owner' },
      actor,
      ref,
      payload: { inputs: { branch, target: 'preview' } },
    };
    const process = { env: { INITIATOR: actor, GITHUB_RUN_ATTEMPT: '1' } };
    const core = { setOutput: (key: string, value: string) => outputs.set(key, value) };
    const result: unknown = runInNewContext(`(async()=>{${script}})()`, {
      github,
      context,
      process,
      core,
    });
    await result;
  };
  await gate('owner', 'refs/heads/main', 'candidate', '');
  assert.equal(outputs.get('baseline'), 'initial');
  assert.equal(outputs.get('sha'), sha);
  await gate('owner', 'refs/heads/main', 'candidate', 'b'.repeat(40));
  assert.equal(outputs.get('baseline'), 'b'.repeat(40));
  await assert.rejects(gate('other', 'refs/heads/main', 'candidate', ''));
  await assert.rejects(gate('owner', 'refs/heads/other', 'candidate', ''));
  await assert.rejects(gate('owner', 'refs/heads/main', '../test', ''));
  await assert.rejects(gate('owner', 'refs/heads/main', 'absent', ''));
});

test('optional messenger credentials require a complete group and separate preview restrictions', () => {
  const config = targetConfig('preview', installation);
  const discord = {
    DISCORD_PUBLIC_KEY: 'a'.repeat(64),
    DISCORD_APPLICATION_ID: '111111111111111111',
    DISCORD_BOT_TOKEN: 'test',
  };
  const env = { ...credentials(), ...discord };
  assert.throws(() => runtimeValues(config, 'preview', env), /DISCORD_ADMIN_USER_ID/);
  const enabled: Record<string, string> = runtimeValues(config, 'preview', {
    ...env,
    DISCORD_ADMIN_USER_ID: '211111111111111111',
  });
  assert.equal(enabled.DISCORD_PUBLIC_KEY, discord.DISCORD_PUBLIC_KEY);
  assert.throws(
    () =>
      runtimeValues(config, 'preview', {
        ...env,
        DISCORD_ADMIN_USER_ID: '211111111111111111',
        DISCORD_PUBLIC_KEY: 'short',
      }),
    /Invalid Discord/,
  );
  assert.equal(enabled.WHATSAPP_ACCESS_TOKEN, 'disabled');
  assert.throws(
    () => runtimeValues(config, 'preview', { ...credentials(), WHATSAPP_ACCESS_TOKEN: 'test' }),
    /WHATSAPP_PHONE_NUMBER_ID/,
  );
});

test('preview combines verified WhatsApp phones and rejects invalid or oversized lists', () => {
  const env = {
    ...credentials(),
    WHATSAPP_ACCESS_TOKEN: 'test',
    WHATSAPP_APP_SECRET: 'test',
    WHATSAPP_VERIFY_TOKEN: 'v'.repeat(32),
    WHATSAPP_PHONE_NUMBER: '15550000000',
    WHATSAPP_PHONE_NUMBER_ID: '123',
    WHATSAPP_BUSINESS_ACCOUNT_ID: '444',
    WHATSAPP_ADMIN_PHONE: '15550000001',
    WHATSAPP_EXTRA_PHONES: '15550000002, 15550000003',
  };
  const values = (extra: string, target: Target = 'preview'): Record<string, string> =>
    runtimeValues(targetConfig(target, installation), target, {
      ...env,
      WHATSAPP_EXTRA_PHONES: extra,
    });
  assert.equal(values('').WHATSAPP_ADMIN_PHONE, env.WHATSAPP_ADMIN_PHONE);
  assert.throws(
    () =>
      runtimeValues(targetConfig('production', installation), 'production', {
        ...env,
        WHATSAPP_VERIFY_TOKEN: 'short',
      }),
    /Invalid WhatsApp/,
  );
  assert.equal(
    values(env.WHATSAPP_EXTRA_PHONES).WHATSAPP_ADMIN_PHONE,
    '15550000001,15550000002,15550000003',
  );
  assert.equal(values(env.WHATSAPP_EXTRA_PHONES, 'production').WHATSAPP_ADMIN_PHONE, undefined);
  for (const extra of [
    '*',
    '15550000002,',
    '15550000002,15550000003,15550000004,15550000005,15550000006',
  ]) {
    assert.throws(() => values(extra), /WHATSAPP_EXTRA_PHONES/);
  }
});

test('Discord registration upserts only the configured application’s DM commands', async () => {
  const { registerDiscordCommands } = await import('../../scripts/discord-commands.js');
  const app = '123456789012345678';
  const env = { DISCORD_APPLICATION_ID: ` ${app} `, DISCORD_BOT_TOKEN: ' synthetic ' };
  const names: string[] = [];
  await registerDiscordCommands(env, async (url, init) => {
    assert.equal(url, `https://discord.com/api/v10/applications/${app}/commands`);
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bot synthetic');
    assert.equal(init.redirect, 'error');
    assert.ok(typeof init.body === 'string');
    const command = z
      .object({ name: z.string(), contexts: z.array(z.number()) })
      .parse(JSON.parse(init.body));
    assert.deepEqual(command.contexts, [1]);
    names.push(command.name);
    return Response.json({});
  });
  assert.deepEqual(names.sort(), ['merge', 'start', 'unlink']);
  await assert.rejects(
    registerDiscordCommands(env, async () => new Response(null, { status: 403 })),
    /HTTP 403/,
  );
});

test('Reset preview is an owner-only manual workflow serialized with preview Deploy', async () => {
  const reset = z
    .object({
      on: z.strictObject({
        workflow_dispatch: z.object({
          inputs: z.strictObject({
            confirm: z.object({ type: z.literal('boolean'), default: z.literal(false) }),
          }),
        }),
      }),
      permissions: z.strictObject({ contents: z.literal('read') }),
      jobs: z.strictObject({
        reset: job.extend({
          environment: z.literal('preview'),
          if: z.string(),
          concurrency: z.object({
            group: z.literal('daymerit-deploy-preview'),
            'cancel-in-progress': z.literal(false),
          }),
        }),
      }),
    })
    .parse(parse(await readFile('.github/workflows/reset-preview.yml', 'utf8')));
  const guard = reset.jobs.reset.if;
  assert.equal(guard, `inputs.confirm && ${workflow.jobs.publish.if}`);
  const commands = reset.jobs.reset.steps.flatMap((step) => (step.run ? [step.run] : []));
  assert.deepEqual(commands, [
    'npm ci --ignore-scripts --no-audit --no-fund',
    'node --import tsx scripts/release/reset-preview.ts',
  ]);
  const secrets = Object.values(reset.jobs.reset.steps.at(-1)?.env ?? {}).filter((value) =>
    value.includes('secrets.'),
  );
  assert.deepEqual(secrets.sort(), [
    '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
    '${{ secrets.CLOUDFLARE_API_TOKEN }}',
  ]);
});
