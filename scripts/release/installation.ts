import { z } from 'zod';
import { DEFAULT_DOCS_SITE_URL, infoOrigin } from '../../src/shared/config.js';
import type { Target } from './worker-config.js';

// Only fixed operator guidance belongs here. Keep service responses and secret values private.
export class ReleaseError extends Error {}

// Prevent accidental workstation releases. GitHub environment permissions protect live credentials.
export function checkReleaseContext(target: Target, mode: string, env: NodeJS.ProcessEnv) {
  if (target !== 'production' || (mode !== 'deploy' && mode !== 'publish')) {
    return;
  }
  if (
    mode !== 'publish' ||
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_JOB !== 'publish' ||
    !env.GITHUB_REPOSITORY ||
    env.GITHUB_WORKFLOW_REF !==
      `${env.GITHUB_REPOSITORY}/.github/workflows/deploy.yml@refs/heads/main`
  ) {
    throw new ReleaseError(
      'Run production migrations and releases through GitHub Actions → Deploy.',
    );
  }
}

export function required(name: string, env: NodeJS.ProcessEnv = process.env) {
  const value = env[name]?.trim();
  if (!value || /^(change-me|replace-)/i.test(value)) {
    throw new ReleaseError(`Missing release setting: ${name}`);
  }
  return value;
}

const httpsOrigin = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).refine((value) => {
  const url = URL.parse(value);
  return url?.origin === value && !url.port && !url.hostname.endsWith('.invalid');
});
const resource = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/)
  .refine((s) => !s.endsWith('-preview'));
const database = z
  .uuid()
  .toLowerCase()
  .refine((value) => value !== '00000000-0000-0000-0000-000000000000');

function setting(schema: z.ZodType<string>, name: string, env: NodeJS.ProcessEnv) {
  const result = schema.safeParse(required(name, env));
  if (!result.success) {
    throw new ReleaseError(`Invalid release setting: ${name}`);
  }
  return result.data;
}

export function productionSettings(env: NodeJS.ProcessEnv) {
  const workerName = setting(resource, 'WORKER_NAME', env);
  return {
    workerName,
    queuePrefix: env.QUEUE_PREFIX ? setting(resource, 'QUEUE_PREFIX', env) : workerName,
    databaseName: env.DATABASE_NAME ? setting(resource, 'DATABASE_NAME', env) : workerName,
    databaseId: setting(database, 'DATABASE_ID', env),
  };
}

export function targetOrigin(target: Target, env: NodeJS.ProcessEnv) {
  const origin = setting(httpsOrigin, 'PUBLIC_URL', env);
  if (target === 'production') {
    return origin;
  }
  const { hostname } = new URL(origin);
  if (hostname.startsWith('preview.')) {
    throw new ReleaseError('Set PUBLIC_URL to the production origin before deploying preview.');
  }
  return `https://preview.${hostname}`;
}

export function previewDatabase(env: NodeJS.ProcessEnv, productionId: string) {
  const id = setting(database, 'PREVIEW_DATABASE_ID', env);
  if (id === productionId) {
    throw new ReleaseError('Preview cannot use production D1');
  }
  return id;
}

// Only these public fields can reach the browser bundle and release manifest.
export function siteSettings(env: NodeJS.ProcessEnv, target: Target, origin: string) {
  const shortcut = target === 'preview' ? 'PREVIEW_APPLE_SHORTCUT_URL' : 'APPLE_SHORTCUT_URL';
  if (
    target === 'preview' &&
    env[shortcut] &&
    env[shortcut].trim().toLowerCase() === env.APPLE_SHORTCUT_URL?.trim().toLowerCase()
  ) {
    throw new ReleaseError('Preview cannot reuse the production Apple Shortcut.');
  }
  const production = env.PUBLIC_URL || origin;
  const info = infoOrigin(origin, target === 'preview' ? env.PREVIEW_INFO_URL : env.INFO_URL);
  const stats = env.STATS_URL
    ? setting(httpsOrigin, 'STATS_URL', env)
    : `https://stats.${new URL(production).hostname}`;
  const previewStats = env.PREVIEW_STATS_URL
    ? setting(httpsOrigin, 'PREVIEW_STATS_URL', env)
    : `https://stats.preview.${new URL(production).hostname}`;
  if (origin.startsWith('https://') && !new URL(production).hostname.startsWith('preview.')) {
    const preview = targetOrigin('preview', { PUBLIC_URL: production });
    const domains = [
      production,
      preview,
      stats,
      previewStats,
      infoOrigin(production, env.INFO_URL),
      infoOrigin(preview, env.PREVIEW_INFO_URL),
    ];
    if (
      domains.some((domain) => !httpsOrigin.safeParse(domain).success) ||
      new Set(domains).size !== domains.length
    ) {
      throw new ReleaseError(
        'Use distinct HTTPS origins for the app, site, preview and dashboard.',
      );
    }
  }
  return {
    PUBLIC_URL: origin,
    INFO_URL: info,
    STATS_URL: target === 'preview' ? previewStats : stats,
    SUPPORT_EMAIL: setting(z.email(), 'SUPPORT_EMAIL', env),
    DOCS_SITE_URL: env.DOCS_SITE_URL
      ? setting(httpsOrigin, 'DOCS_SITE_URL', env)
      : DEFAULT_DOCS_SITE_URL,
    APPLE_SHORTCUT_URL: env[shortcut]
      ? setting(
          z.string().regex(/^https:\/\/www\.icloud\.com\/shortcuts\/[a-fA-F0-9]{32}$/),
          shortcut,
          env,
        )
      : '',
  };
}
