import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { z } from 'zod';
import { ReleaseError, productionSettings, previewDatabase, targetOrigin } from './installation.js';

export const targetSchema = z.enum(['production', 'preview']);
export type Target = z.infer<typeof targetSchema>;
const name = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const databaseId = z.string().regex(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/);
const worker = z.strictObject({
  name,
  main: z.literal('src/server/worker.ts'),
  durable_objects: z.strictObject({
    bindings: z.tuple([
      z.strictObject({
        name: z.literal('DISCORD_GATEWAY'),
        class_name: z.literal('DiscordGateway'),
      }),
    ]),
  }),
  migrations: z.tuple([
    z.strictObject({
      tag: z.literal('discord-v1'),
      new_sqlite_classes: z.tuple([z.literal('DiscordGateway')]),
    }),
  ]),
  rules: z.tuple([
    z.strictObject({
      type: z.literal('Data'),
      globs: z.tuple([z.literal('**/*.woff2'), z.literal('**/*.ttf')]),
      fallthrough: z.literal(true),
    }),
  ]),
  compatibility_date: z.iso.date(),
  workers_dev: z.literal(false),
  preview_urls: z.literal(false),
  observability: z.object({
    enabled: z.literal(true),
    logs: z.object({ invocation_logs: z.literal(false) }),
  }),
  triggers: z.object({ crons: z.tuple([z.literal('0 3 * * *'), z.literal('*/5 * * * *')]) }),
  assets: z.strictObject({
    binding: z.literal('ASSETS'),
    directory: z.literal('./dist'),
    run_worker_first: z.array(z.string()),
  }),
  d1_databases: z.tuple([
    z.strictObject({
      binding: z.literal('DB'),
      database_name: name,
      database_id: databaseId,
      migrations_dir: z.literal('migrations'),
    }),
  ]),
  routes: z.tuple([z.strictObject({ pattern: z.string(), custom_domain: z.literal(true) })]),
  queues: z.object({
    producers: z.array(z.object({ binding: z.string(), queue: name })).length(2),
    consumers: z
      .array(
        z.object({
          queue: name,
          dead_letter_queue: name,
          max_batch_size: z.literal(1),
          max_batch_timeout: z.literal(0),
          max_retries: z.int(),
          max_concurrency: z.int().positive(),
        }),
      )
      .length(2),
  }),
  ratelimits: z
    .array(
      z.object({
        name: z.string(),
        namespace_id: z.string(),
        simple: z.object({ limit: z.int().positive(), period: z.literal(60) }),
      }),
    )
    .length(3),
});
export type WorkerConfig = z.infer<typeof worker>;

function checkQueues(config: WorkerConfig, preview: boolean) {
  for (const kind of ['mail', 'scoring']) {
    const binding = config.queues.producers.find(
      (p) => p.binding === `${kind.toUpperCase()}_QUEUE`,
    );
    const queue = binding?.queue;
    const suffix = `-preview-${kind}`;
    const consumer = config.queues.consumers.find((c) => c.queue === queue);
    if (
      !queue?.endsWith(`-${kind}`) ||
      queue.endsWith(suffix) !== preview ||
      consumer?.dead_letter_queue !== `${queue}-dead` ||
      consumer.max_retries !== (kind === 'mail' ? 2 : 20)
    ) {
      throw new ReleaseError(`Invalid ${kind} queue, consumer or dead-letter binding`);
    }
  }
}

export function validateWorkerConfig(raw: unknown, origin: string, preview = false) {
  const config = worker.parse(raw);
  const paths = [
    '/api/*',
    '/',
    '/oauth/*',
    '/.well-known/*',
    '/mcp',
    '/shortcuts/message',
    '/webhook',
    '/webhook/whatsapp',
    '/webhook/discord',
  ];
  const actual = config.assets.run_worker_first;
  if (paths.length !== actual.length || paths.some((path) => !actual.includes(path))) {
    throw new ReleaseError(
      'Only the app root, API and protocol endpoints may invoke the Worker before static assets.',
    );
  }
  if (`https://${config.routes[0].pattern}` !== origin) {
    throw new ReleaseError('Custom domain route must match PUBLIC_URL.');
  }
  for (const [index, limit] of [20, 60, 120].entries()) {
    const binding = config.ratelimits.find((r) => r.name === `RL_BURST_${limit}M`);
    if (
      binding?.simple.limit !== limit ||
      binding.namespace_id !== String((preview ? 3001 : 2001) + index)
    ) {
      throw new ReleaseError(`Invalid rate limit for RL_BURST_${limit}M`);
    }
  }
  checkQueues(config, preview);
  return config;
}

const path = 'wrangler.jsonc';
const source = await readFile(path, 'utf8');

export function checkWorkerConfig(): WorkerConfig {
  const parsed = ts.parseConfigFileTextToJson(path, source);
  if (parsed.error) {
    throw new ReleaseError('Invalid Wrangler JSONC configuration.');
  }
  const config = validateWorkerConfig(parsed.config, 'https://local.invalid');
  if (config.d1_databases[0].database_id !== '00000000-0000-0000-0000-000000000000') {
    throw new ReleaseError('Keep remote D1 identifiers out of the local Wrangler configuration.');
  }
  return config;
}

export function offsetPreviewLimits(bindings: { namespace_id: string }[]) {
  for (const binding of bindings) {
    binding.namespace_id = String(Number(binding.namespace_id) + 1000);
  }
}

export function targetConfig(target: Target, env: NodeJS.ProcessEnv) {
  const config = checkWorkerConfig();
  const settings = productionSettings(env);
  const preview = target === 'preview';
  const suffix = preview ? '-preview' : '';
  const database = config.d1_databases[0];
  database.database_id = preview ? previewDatabase(env, settings.databaseId) : settings.databaseId;
  database.database_name = `${settings.databaseName}${suffix}`;
  config.name = `${settings.workerName}${suffix}`;
  const origin = targetOrigin(target, env);
  config.routes[0].pattern = new URL(origin).hostname;
  if (preview) {
    offsetPreviewLimits(config.ratelimits);
  }
  for (const binding of [...config.queues.producers, ...config.queues.consumers]) {
    const kind = binding.queue.endsWith('-mail') ? 'mail' : 'scoring';
    binding.queue = `${settings.queuePrefix}${suffix}-${kind}`;
    if ('dead_letter_queue' in binding) {
      binding.dead_letter_queue = `${binding.queue}-dead`;
    }
  }
  return validateWorkerConfig(config, origin, preview);
}
