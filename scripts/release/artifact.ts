import { readFile } from 'node:fs/promises';
import { ReleaseError, siteSettings } from './installation.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { type WorkerConfig, type Target, targetConfig } from './worker-config.js';

export const artifact = 'output/release';
export const configPath = 'output/release-wrangler.json';
export const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);

export function releaseEnvironment(env: NodeJS.ProcessEnv) {
  return {
    PATH: env.PATH,
    HOME: env.HOME,
    TMPDIR: env.TMPDIR,
    PLAYWRIGHT_BROWSERS_PATH: env.PLAYWRIGHT_BROWSERS_PATH,
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
    HUSKY: '0',
    CI: 'true',
  };
}

export function wrangler(args: string[], live = false) {
  const env = releaseEnvironment(process.env);
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      '--config',
      'release-wrangler.json',
      ...args,
    ],
    {
      cwd: 'output',
      env: live
        ? {
            ...env,
            CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
            CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
          }
        : env,
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
}

function writeConfig(config: WorkerConfig, packaged: boolean) {
  const base = packaged ? 'release' : '..';
  const database = config.d1_databases[0];
  const mapped = {
    ...config,
    main: packaged ? 'release/server/worker.mjs' : `../${config.main}`,
    assets: { ...config.assets, directory: `${base}/dist` },
    d1_databases: [{ ...database, migrations_dir: `${base}/migrations` }],
  };
  writeFileSync(configPath, JSON.stringify(mapped));
}

export async function contentsDigest(root: string) {
  const hash = createHash('sha256');
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
    const file = join(root, name);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      continue;
    }
    if (!stat.isFile() || name.split('/').some((part) => part.startsWith('.'))) {
      throw new ReleaseError('Unsupported file in release package.');
    }
    const digest = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
    hash.update(JSON.stringify([name, digest]));
  }
  return hash.digest('hex');
}

// Wrangler emits content-addressed modules next to the bundled entry point.
// Only the renderer and the chart fonts belong in the executable artifact.
function workerModules(directory: string) {
  const files = readdirSync(directory);
  return [
    'index_bg.wasm',
    'calendar-cjk.ttf',
    'onest-latin-wght-normal.woff2',
    'onest-latin-ext-wght-normal.woff2',
    'onest-cyrillic-wght-normal.woff2',
  ].map((suffix) => {
    const matches = files.filter(
      (name) => /^[a-f0-9]{40}-/.test(name) && name.slice(41) === suffix,
    );
    const file = matches[0];
    if (!file || matches.length !== 1 || !lstatSync(join(directory, file)).isFile()) {
      throw new ReleaseError('Missing or ambiguous Worker module.');
    }
    return file;
  });
}

async function manifest(
  root: string,
  sha: string,
  target: Target,
  config: WorkerConfig,
  site: ReturnType<typeof siteSettings>,
) {
  const version = z
    .object({ buildId: z.string().regex(/^[a-f0-9]{64}$/) })
    .parse(JSON.parse(await readFile(join(root, 'dist/version.json'), 'utf8')));
  for (const path of [
    'dist/index.html',
    'dist/app.js',
    'dist/sw.js',
    'server/worker.mjs',
    'migrations/0001_events.sql',
  ]) {
    if (!lstatSync(join(root, path)).isFile()) {
      throw new ReleaseError('Missing release file');
    }
  }
  return { sha: shaSchema.parse(sha), target, buildId: version.buildId, config, site };
}

export async function verifyPackage(
  root: string,
  sha: string,
  target: Target,
  config: WorkerConfig,
  expected: string,
  site: ReturnType<typeof siteSettings>,
) {
  const actual = await contentsDigest(root);
  if (actual !== expected) {
    throw new ReleaseError('Release digest mismatch');
  }
  const files = readdirSync(root).sort().join(',');
  if (
    files !== 'dist,manifest.json,migrations,server' ||
    readdirSync(join(root, 'server')).length !== workerModules(join(root, 'server')).length + 1 ||
    readdirSync(join(root, 'migrations')).some((path) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(path))
  ) {
    throw new ReleaseError('Unexpected artifact content.');
  }
  const metadata = await manifest(root, sha, target, config, site);
  const saved = await readFile(join(root, 'manifest.json'), 'utf8');
  if (JSON.stringify(metadata) !== saved) {
    throw new ReleaseError('Release source, environment or configuration mismatch');
  }
  return metadata;
}

export async function preflightPackage(sha: string, target: Target, digest: string) {
  const config = targetConfig(target, process.env);
  const site = siteSettings(process.env, target, `https://${config.routes[0].pattern}`);
  const metadata = await verifyPackage(artifact, sha, target, config, digest, site);
  writeConfig(config, true);
  wrangler(['deploy', '--dry-run', '--no-bundle']);
  return metadata;
}

// Build outside the secret-bearing job. Reject changes to tested bytes before packaging.
export async function checkAndBundle(sha: string, target: Target) {
  const config = targetConfig(target, process.env);
  const site = siteSettings(process.env, target, `https://${config.routes[0].pattern}`);
  const env = { ...releaseEnvironment(process.env), ...site };
  const npm = (script: string, releaseTests = false) =>
    execFileSync('npm', ['run', script], {
      env: releaseTests ? { ...env, DAYMERIT_RELEASE_TESTS: '1' } : env,
      stdio: 'inherit',
    });
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (shaSchema.parse(sha) !== head) {
    throw new ReleaseError('Checkout is not the selected release commit');
  }
  for (const path of [artifact, 'output/release-bundle']) {
    rmSync(path, { recursive: true, force: true });
  }
  mkdirSync(join(artifact, 'server'), { recursive: true });
  npm('check:commit');
  npm('test', true);
  npm('build');
  writeConfig(config, false);
  wrangler(['deploy', '--dry-run', '--outdir', 'release-bundle']);
  for (const file of workerModules('output/release-bundle')) {
    cpSync(join('output/release-bundle', file), join(artifact, 'server', file));
  }
  cpSync('output/release-bundle/worker.js', join(artifact, 'server/worker.mjs'));
  cpSync('migrations', join(artifact, 'migrations'), { recursive: true });
  const assets = await contentsDigest('dist');
  npm('test:e2e', true);
  npm('scan:publication');
  cpSync('dist', join(artifact, 'dist'), { recursive: true });
  const packaged = await contentsDigest(join(artifact, 'dist'));
  if (assets !== packaged) {
    throw new ReleaseError('Public files changed during release checks');
  }
  const metadata = await manifest(artifact, sha, target, config, site);
  writeFileSync(join(artifact, 'manifest.json'), JSON.stringify(metadata));
  return contentsDigest(artifact);
}
