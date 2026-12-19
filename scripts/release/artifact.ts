import { buildTransition } from './transition/build.js';
import { surfaces, writeSurfaces, surfaceConfig, releaseScope } from './surfaces.js';
import { readFile } from 'node:fs/promises';
import { ReleaseError, siteSettings } from './installation.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { type WorkerConfig, type Target, targetConfig } from './worker-config.js';

export const artifact = 'output/release';
const configPath = 'output/release-wrangler.json';
const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);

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

export function wrangler(args: string[], live = false, config = 'release-wrangler.json') {
  const env = releaseEnvironment(process.env);
  execFileSync(
    process.execPath,
    [resolve('node_modules/wrangler/bin/wrangler.js'), '--config', config, ...args],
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

function writeConfig(config: WorkerConfig, packaged: boolean, transition: boolean) {
  const base = packaged ? 'release' : '..';
  const database = config.d1_databases[0];
  const source = transition ? 'transition.ts' : `../${config.main}`;
  const mapped = {
    ...config,
    main: packaged ? 'release/server/worker.mjs' : source,
    assets: {
      ...config.assets,
      ...(transition ? { run_worker_first: true } : {}),
      directory: `${base}/dist`,
    },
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
    'site/worker.mjs',
    'site/dist/index.html',
    'site/dist/terms.html',
    'site/dist/privacy.html',
    'site/dist/landing.js',
    'stats/worker.mjs',
    'stats/dist/index.html',
    'stats/dist/stats.js',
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
  const scope = releaseScope(target, process.env);
  if (scope === 'transition') {
    const oldVersion = z
      .object({ buildId: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(JSON.parse(await readFile(join(root, 'dist/previous/version.json'), 'utf8')));
    version.buildId = oldVersion.buildId;
  }
  return {
    sha: shaSchema.parse(sha),
    target,
    buildId: version.buildId,
    config,
    site,
    workers: surfaces(config, site),
    scope,
  };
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
    files !== 'dist,manifest.json,migrations,server,site,stats' ||
    ['site', 'stats'].some(
      (name) => readdirSync(join(root, name)).sort().join(',') !== 'dist,worker.mjs',
    ) ||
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
  writeConfig(config, true, metadata.scope === 'transition');
  wrangler(['deploy', '--dry-run', '--no-bundle']);
  writeSurfaces(metadata.workers, true);
  for (const name of ['site', 'stats'] as const) {
    wrangler(['deploy', '--dry-run', '--no-bundle'], false, surfaceConfig(name));
  }
  return metadata;
}

const roots = {
  dist: 'dist',
  'site/dist': 'output/build/site',
  'stats/dist': 'output/build/stats',
};
function bundleSurfaces(config: WorkerConfig, site: ReturnType<typeof siteSettings>) {
  writeSurfaces(surfaces(config, site), false);
  for (const name of ['site', 'stats'] as const) {
    const folder = `release-bundle/${name}`;
    const entry = name === 'site' ? 'worker.js' : 'routes.js';
    wrangler(['deploy', '--dry-run', '--outdir', folder], false, surfaceConfig(name));
    cpSync(join('output', folder, entry), join(artifact, name, 'worker.mjs'));
  }
}

function verifyCheckout(sha: string) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (shaSchema.parse(sha) !== head) {
    throw new ReleaseError('Checkout is not the selected release commit');
  }
}

// Produce a single candidate for all checks and the publish job.
export async function buildPackage(sha: string, target: Target) {
  const config = targetConfig(target, process.env);
  const site = siteSettings(process.env, target, `https://${config.routes[0].pattern}`);
  const env = { ...releaseEnvironment(process.env), ...site };
  verifyCheckout(sha);
  for (const path of [artifact, 'output/release-bundle']) {
    rmSync(path, { recursive: true, force: true });
  }
  mkdirSync(join(artifact, 'server'), { recursive: true });
  execFileSync('npm', ['run', 'build'], { env, stdio: 'inherit' });
  const transition = releaseScope(target, process.env) === 'transition';
  if (transition) {
    buildTransition(sha, env);
  }
  writeConfig(config, false, transition);
  wrangler(['deploy', '--dry-run', '--outdir', 'release-bundle']);
  for (const file of workerModules('output/release-bundle')) {
    cpSync(join('output/release-bundle', file), join(artifact, 'server', file));
  }
  cpSync(
    transition ? 'output/release-bundle/transition.js' : 'output/release-bundle/worker.js',
    join(artifact, 'server/worker.mjs'),
  );
  cpSync('migrations', join(artifact, 'migrations'), { recursive: true });
  bundleSurfaces(config, site);
  for (const [dest, source] of Object.entries(roots)) {
    cpSync(source, join(artifact, dest), { recursive: true });
  }
  if (transition) {
    cpSync('output/previous/dist', join(artifact, 'dist/previous'), { recursive: true });
    rmSync(join(artifact, 'dist/previous/_headers'), { force: true });
  }
  execFileSync('npm', ['run', 'scan:publication'], { env, stdio: 'inherit' });
  const metadata = await manifest(artifact, sha, target, config, site);
  writeFileSync(join(artifact, 'manifest.json'), JSON.stringify(metadata));
  return contentsDigest(artifact);
}

export const checkLane = z.enum(['desktop', 'mobile', 'unit', 'other']);

export async function checkPackage(
  sha: string,
  target: Target,
  digest: string,
  lane?: z.infer<typeof checkLane>,
) {
  const config = targetConfig(target, process.env);
  const site = siteSettings(process.env, target, `https://${config.routes[0].pattern}`);
  verifyCheckout(sha);
  await verifyPackage(artifact, sha, target, config, digest, site);
  const env = { ...releaseEnvironment(process.env), ...site };
  const npm = (script: string, ...args: string[]) => {
    const isTest = script === 'test' || script === 'test:e2e';
    execFileSync('npm', ['run', script, ...args], {
      env: isTest ? { ...env, DAYMERIT_RELEASE_TESTS: '1' } : env,
      stdio: 'inherit',
    });
  };
  // The verified package can include assets added after the local build.
  for (const [source, dest] of Object.entries(roots)) {
    cpSync(join(artifact, source), dest, { recursive: true });
  }
  if (!lane || lane === 'other') {
    npm('check:commit');
  }
  if (!lane || lane === 'unit') {
    npm('test');
  }
  if (!lane || lane === 'desktop' || lane === 'mobile') {
    npm('test:e2e', ...(lane ? ['--', `--project=${lane}`] : []));
  }
  for (const [source, dest] of Object.entries(roots)) {
    const checked = await contentsDigest(dest);
    const expected = await contentsDigest(join(artifact, source));
    if (expected !== checked) {
      throw new ReleaseError('Public files changed during release checks');
    }
  }
}
