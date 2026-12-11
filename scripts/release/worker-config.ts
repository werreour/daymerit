import ts from 'typescript';
import { z } from 'zod';
import { readFileSync } from 'node:fs';

export function checkWorkerConfig(origin: string): void {
  const parsed = ts.parseConfigFileTextToJson(
    'wrangler.jsonc',
    readFileSync('wrangler.jsonc', 'utf8'),
  );
  if (parsed.error) {
    throw Error('Invalid Wrangler JSONC configuration.');
  }
  const configValue: unknown = parsed.config;
  const rateLimitBindingSchema = z.object({
    name: z.string(),
    namespace_id: z.string(),
    simple: z.object({
      limit: z.number().int().positive(),
      period: z.number().int().positive(),
    }),
  });
  const config = z
    .object({
      workers_dev: z.boolean().optional(),
      preview_urls: z.boolean().optional(),
      assets: z.object({ run_worker_first: z.array(z.string()) }),
      routes: z
        .array(z.object({ pattern: z.string(), custom_domain: z.boolean().optional() }))
        .optional(),
      ratelimits: z.array(rateLimitBindingSchema).optional(),
    })
    .parse(configValue);
  const expectedWorkerPaths = [
    '/api/*',
    '/oauth/*',
    '/.well-known/*',
    '/mcp',
    '/shortcuts/message',
    '/webhook',
  ];
  if (
    config.assets.run_worker_first.length !== expectedWorkerPaths.length ||
    expectedWorkerPaths.some((path) => !config.assets.run_worker_first.includes(path))
  ) {
    throw Error('Only API and protocol endpoints may invoke the Worker before static assets.');
  }
  if (config.workers_dev !== false || config.preview_urls !== false) {
    throw Error('workers.dev and preview URLs must remain disabled.');
  }
  if (
    !config.routes?.some(
      (route) => route.custom_domain && route.pattern === new URL(origin).hostname,
    )
  ) {
    throw Error('Custom domain route must match PUBLIC_URL.');
  }
  const expectedRateLimits = [
    { name: 'RL_BURST_20M', namespaceId: '2001', limit: 20, period: 60 },
    { name: 'RL_BURST_60M', namespaceId: '2002', limit: 60, period: 60 },
    { name: 'RL_BURST_120M', namespaceId: '2003', limit: 120, period: 60 },
  ] as const;
  const declaredRateLimits = config.ratelimits ?? [];
  const namespaceIds = declaredRateLimits.map((entry) => entry.namespace_id.trim());
  if (namespaceIds.some((id) => !id) || new Set(namespaceIds).size !== namespaceIds.length) {
    throw Error('Wrangler ratelimits bindings must declare unique non-empty namespace_id values.');
  }
  for (const expected of expectedRateLimits) {
    const binding = declaredRateLimits.find((entry) => entry.name === expected.name);
    if (
      !binding ||
      binding.namespace_id !== expected.namespaceId ||
      binding.simple.limit !== expected.limit ||
      binding.simple.period !== expected.period
    ) {
      throw Error(
        `Wrangler ratelimits must declare ${expected.name} (namespace_id ${expected.namespaceId}, ${expected.limit}/${expected.period}s).`,
      );
    }
  }
}
