import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { parse } from 'yaml';
import { test } from 'vitest';
import { z } from 'zod';
import { contentsDigest, releaseEnvironment, verifyPackage } from '../scripts/release/artifact.js';
import { ReleaseError, required, runtimeValues } from '../scripts/release/configuration.js';
import { publish, resetSql, type Adapter } from '../scripts/release/publish.js';
import {
  checkWorkerConfig,
  targetConfig,
  validateWorkerConfig,
  type Target,
} from '../scripts/release/worker-config.js';
import { database } from './database.js';

const sha = 'a'.repeat(40);
const buildId = 'f'.repeat(64);
const id = randomUUID();
function credentials() {
  return {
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
    PREVIEW_TELEGRAM_USER_ID: '101',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: '@Example.test',
    PREVIEW_GENERATION: randomUUID(),
    BACKUP_READY: 'true',
  };
}

test('release diagnostics identify missing settings without including their contents', () => {
  assert.throws(
    () => required('PASSWORD_PEPPER', { PASSWORD_PEPPER: 'replace-private' }),
    (error: unknown) =>
      error instanceof ReleaseError && error.message === 'Missing release setting: PASSWORD_PEPPER',
  );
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
  assert.throws(() => targetConfig('preview', config.d1_databases[0].database_id));
  assert.throws(() => targetConfig('preview'), /PREVIEW_DATABASE_ID/);
  const preview = targetConfig('preview', id);
  assert.throws(() =>
    runtimeValues(preview, 'preview', { ...credentials(), PREVIEW_TELEGRAM_USER_ID: '' }),
  );
  assert.throws(() =>
    runtimeValues(preview, 'preview', { ...credentials(), TELEGRAM_BOT_USERNAME: 'LIVE_bot' }),
  );
  const env = credentials();
  const child = releaseEnvironment(env);
  for (const key of Object.keys(env)) {
    assert.ok(!(key in child));
  }
});

test('release manifest binds checked public bytes, Worker, migrations, target and source', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-artifact-'));
  const config = checkWorkerConfig();
  try {
    for (const dir of ['dist', 'migrations', 'server']) {
      mkdirSync(join(root, dir));
    }
    for (const path of [
      'dist/index.html',
      'dist/sw.js',
      'dist/app.js',
      'server/worker.mjs',
      'migrations/0001_events.sql',
    ]) {
      writeFileSync(join(root, path), 'checked');
    }
    writeFileSync(join(root, 'dist/version.json'), JSON.stringify({ buildId }));
    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({ sha, target: 'production', buildId, config }),
    );
    const digest = contentsDigest(root);
    assert.equal(verifyPackage(root, sha, 'production', config, digest).buildId, buildId);
    assert.throws(() => verifyPackage(root, sha, 'preview', targetConfig('preview', id), digest));
    assert.throws(() => verifyPackage(root, 'b'.repeat(40), 'production', config, digest));
    writeFileSync(join(root, 'dist/app.js'), 'replaced');
    assert.throws(() => verifyPackage(root, sha, 'production', config, digest));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function simulate(target: Target, fault = '') {
  const config = targetConfig(target, id);
  const env = credentials();
  const { sqlite } = database();
  sqlite.exec(`CREATE TABLE d1_migrations(name TEXT);INSERT INTO d1_migrations VALUES('sentinel');
    INSERT INTO users(id) VALUES('sample');
    INSERT INTO request_limits VALUES('quota',1,10);
    INSERT INTO preview_release VALUES(1,'old');`);
  const db = config.d1_databases[0];
  const steps: string[] = [];
  const files: string[] = [];
  let hook = '';
  const adapter: Adapter = {
    fetcher: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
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
        if (url.pathname.endsWith(`/d1/database/${db.database_id}`)) {
          return reply({
            name: db.database_name,
            uuid: fault === 'identity' ? randomUUID() : db.database_id,
          });
        }
        if (url.pathname.endsWith(`/workers/scripts/${config.name}/settings`)) {
          return reply({
            bindings: [
              { name: 'DB', id: db.database_id, type: 'd1' },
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
    command: (args) => {
      steps.push(args[0]!);
      if (args[0] === 'deploy') {
        assert.equal(args[1], '--no-bundle');
        const file = args[3]!;
        files.push(file);
        assert.deepEqual(
          JSON.parse(readFileSync(file, 'utf8')),
          runtimeValues(config, target, env),
        );
      }
      if (args[0] === fault) {
        throw Error('remote failure');
      }
    },
    progress: (message) => {
      for (const secret of [
        env.TELEGRAM_BOT_TOKEN,
        env.PASSWORD_PEPPER,
        env.CLOUDFLARE_API_TOKEN,
      ]) {
        assert.ok(!message.includes(secret));
      }
    },
  };
  return {
    run: () => publish({ config, sha, target, buildId }, env, adapter),
    sqlite,
    steps,
    files,
  };
}

test.each(['production', 'preview'] as const)('isolated %s deployment dry run', async (target) => {
  const { run, steps, files, sqlite } = simulate(target);
  try {
    await run();
    const preview = target === 'preview';
    assert.deepEqual(
      steps,
      preview ? ['d1', 'deploy', 'registered', 'reset'] : ['d1', 'deploy', 'registered'],
    );
    for (const name of ['users', 'request_limits']) {
      assert.equal(sqlite.prepare(`SELECT count(*) AS n FROM ${name}`).get()?.n, preview ? 0 : 1);
    }
    assert.equal(sqlite.prepare('SELECT name FROM d1_migrations').get()?.name, 'sentinel');
    assert.throws(() => resetSql(checkWorkerConfig(), randomUUID(), ['preview_release', 'events']));
    assert.equal(existsSync(files[0]!), false);
  } finally {
    sqlite.close();
  }
});

test.each(['identity', 'd1', 'deploy', 'version', 'stale'])(
  'failure in %s stops without retries or preview reset',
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
      if (fault === 'identity') {
        assert.deepEqual(steps, []);
      }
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
    on: z.record(z.string(), z.unknown()),
    jobs: z.object({
      target: job,
      check: job,
      publish: job.extend({ needs: z.array(z.string()), environment: z.string() }),
    }),
  })
  .parse(parse(readFileSync('.github/workflows/deploy.yml', 'utf8')));

test('one owner dispatch pins a repository branch before checks and isolates deployment credentials', async () => {
  const { target, check, publish } = workflow.jobs;
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  assert.deepEqual(publish.needs, ['target', 'check']);
  assert.equal(publish.environment, '${{ inputs.target }}');
  assert.equal(JSON.stringify([target, check]).includes('secrets.'), false);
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
