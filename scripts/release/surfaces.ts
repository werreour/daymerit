import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { z } from 'zod';
import { ReleaseError, type siteSettings } from './installation.js';
import { offsetPreviewLimits, type Target, type WorkerConfig } from './worker-config.js';

const selection = z.enum(['all', 'app', 'site', 'stats', 'transition']);
export function releaseScope(target: Target, env: NodeJS.ProcessEnv) {
  const scope = selection.parse(env.DEPLOY_SCOPE || 'all');
  if (target === 'preview' && scope === 'transition') {
    throw new ReleaseError('Transition releases require production.');
  }
  return scope;
}
const common = {
  name: z.string(),
  compatibility_date: z.iso.date(),
  workers_dev: z.literal(false),
  preview_urls: z.literal(false),
  routes: z.tuple([z.strictObject({ pattern: z.string(), custom_domain: z.literal(true) })]),
};
const assets = { binding: z.literal('ASSETS') };
const siteWorker = z.strictObject({
  ...common,
  main: z.literal('src/site/worker.ts'),
  assets: z.strictObject({
    ...assets,
    directory: z.literal('./output/build/site'),
    run_worker_first: z.tuple([z.literal('/'), z.literal('/api/visit')]),
  }),
  ratelimits: z.tuple([
    z.strictObject({
      name: z.literal('RL_SITE_METRICS'),
      namespace_id: z.string().regex(/^2021$/),
      simple: z.strictObject({ limit: z.literal(20), period: z.literal(60) }),
    }),
  ]),
  services: z.tuple([
    z.strictObject({
      binding: z.literal('METRICS'),
      service: z.literal('daymerit-local'),
      entrypoint: z.literal('PublicMetrics'),
    }),
  ]),
});
const dashboard = z.strictObject({
  ...common,
  main: z.literal('src/stats/server/routes.ts'),
  assets: z.strictObject({
    ...assets,
    directory: z.literal('./output/build/stats'),
    run_worker_first: z.literal(true),
  }),
  d1_databases: z.tuple([
    z.strictObject({
      binding: z.literal('DB'),
      database_name: z.literal('daymerit-local'),
      database_id: z.literal('00000000-0000-0000-0000-000000000000'),
    }),
  ]),
  ratelimits: z
    .array(
      z.strictObject({
        name: z.string(),
        namespace_id: z.string(),
        simple: z.strictObject({ limit: z.number(), period: z.literal(60) }),
      }),
    )
    .length(3),
});
function load(name: string) {
  const path = `wrangler.${name}.jsonc`;
  const parsed = ts.parseConfigFileTextToJson(path, readFileSync(path, 'utf8'));
  if (parsed.error) {
    throw new ReleaseError('Invalid Worker configuration.');
  }
  const raw: unknown = parsed.config;
  return raw;
}
export function localSurfaces() {
  const site = siteWorker.parse(load('site'));
  const stats = dashboard.parse(load('stats'));
  for (const [index, limit] of [20, 60, 120].entries()) {
    const rule = stats.ratelimits[index];
    if (
      rule?.namespace_id !== String(2011 + index) ||
      rule.simple.limit !== limit ||
      rule.name !== `RL_BURST_${limit}M`
    ) {
      throw new ReleaseError('Check the local dashboard rate limits.');
    }
  }
  return { site, stats };
}

export function surfaces(config: WorkerConfig, origins: ReturnType<typeof siteSettings>) {
  const { site, stats } = localSurfaces();
  // The installation validator reserves this suffix for preview Workers.
  if (config.name.endsWith('-preview')) {
    offsetPreviewLimits([...site.ratelimits, ...stats.ratelimits]);
  }
  const { binding, database_id, database_name } = config.d1_databases[0];
  return {
    site: {
      ...site,
      name: `${config.name}-info`,
      routes: [{ pattern: new URL(origins.INFO_URL).hostname, custom_domain: true }],
      services: [{ ...site.services[0], service: config.name }],
    },
    stats: {
      ...stats,
      name: `${config.name}-stats`,
      routes: [{ pattern: new URL(origins.STATS_URL).hostname, custom_domain: true }],
      d1_databases: [{ binding, database_name, database_id }],
    },
  };
}
export function surfaceConfig(name: 'stats' | 'site') {
  return `release-${name}.json`;
}

export function writeSurfaces(configs: ReturnType<typeof surfaces>, packaged: boolean) {
  for (const name of ['site', 'stats'] as const) {
    const config = configs[name];
    const mapped = {
      ...config,
      main: packaged ? `release/${name}/worker.mjs` : `../${config.main}`,
      assets: { ...config.assets, directory: packaged ? `release/${name}/dist` : `build/${name}` },
    };
    writeFileSync(`output/${surfaceConfig(name)}`, JSON.stringify(mapped));
  }
}
