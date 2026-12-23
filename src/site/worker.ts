import { campaignMetric } from '../shared/campaign.js';
import { readBoundedBytes } from '../shared/bytes.js';
import { documentLoad, type SiteMetric, type SiteMetrics } from '../shared/site-metrics.js';

interface SiteEnv {
  ASSETS: { fetch(request: Request): Response | Promise<Response> };
  METRICS: SiteMetrics;
  RL_SITE_METRICS: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

async function record(request: Request, env: SiteEnv, metric: SiteMetric) {
  const ip = request.headers.get('CF-Connecting-IP');
  try {
    const kind = metric.kind === 'campaign' && metric.visit.steps ? 'steps' : metric.kind;
    const limit = await env.RL_SITE_METRICS.limit({ key: `${kind}:${ip ?? 'unknown'}` });
    if (limit.success) {
      await env.METRICS.record(ip, metric);
    }
  } catch {
    console.warn('Site metrics unavailable');
  }
}

function reply(status: number) {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...(status === 405 ? { Allow: 'POST' } : {}),
    },
  });
}

async function visit(request: Request, env: SiteEnv) {
  if (request.method !== 'POST') {
    return reply(405);
  }
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return reply(403);
  }
  if (
    !request.body ||
    request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    return reply(415);
  }
  try {
    const bytes = await readBoundedBytes(request.body.getReader(), 1024, () => new RangeError());
    const parsed = campaignMetric.safeParse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
    );
    if (!parsed.success) {
      return reply(400);
    }
    await record(request, env, {
      kind: 'campaign',
      visit: parsed.data,
    });
    return reply(204);
  } catch (error) {
    return reply(error instanceof RangeError ? 413 : 400);
  }
}

export default {
  async fetch(request: Request, env: SiteEnv, ctx?: { waitUntil(task: Promise<void>): void }) {
    const url = new URL(request.url);
    if (url.pathname === '/api/visit') {
      return visit(request, env);
    }
    const asset = await env.ASSETS.fetch(request);
    if (
      url.pathname !== '/' ||
      asset.status !== 200 ||
      !documentLoad(request) ||
      url.searchParams.get('from') === 'app'
    ) {
      return asset;
    }
    const referrer = URL.parse(request.headers.get('Referer') ?? '');
    const task = record(request, env, {
      kind: 'arrival',
      referrer: referrer?.origin ?? null,
    });
    if (ctx) {
      ctx.waitUntil(task);
    } else {
      await task;
    }
    return asset;
  },
};
