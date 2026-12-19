import { documentLoad, type SiteMetric } from '../../shared/site-metrics.js';
import type { Env } from '../core/types.js';
import { collectUsage } from '../models/usage.js';
import { admitMetric } from '../models/metric-limits.js';
import { countVisit } from '../models/campaign.js';
import { countReferrer, sourceDomain } from '../models/referrers.js';
import { normalizeClientIp } from './middlewares/rate-limit.js';
import { DEFAULT_PUBLIC_URL } from '../../shared/config.js';

export async function recordSiteMetric(
  env: Env,
  ip: string | null,
  metric: SiteMetric,
  legacyVisit?: typeof countVisit,
) {
  if (!collectUsage(env)) {
    return;
  }
  const policy = metric.kind === 'arrival' ? 'arrival' : 'visit';
  const bucket = normalizeClientIp(ip);
  const limit = await env.RL_BURST_20M.limit({
    key: `daymerit:${policy}:${bucket}`,
  });
  if (!limit.success) {
    return;
  }
  if (metric.kind === 'campaign') {
    if (legacyVisit) {
      await legacyVisit(env, metric.visit);
    } else {
      await countVisit(env, metric.visit, bucket);
    }
    return;
  }
  const source = sourceDomain(
    metric.referrer,
    new URL(env.PUBLIC_URL || DEFAULT_PUBLIC_URL).hostname,
  );
  // The previous Worker still uses second-based windows until cutover.
  if (!legacyVisit && source !== 'Internal' && source !== 'Direct / unknown') {
    const allowed = await admitMetric(env, 'arrival', source, bucket);
    if (!allowed) {
      await countReferrer(env, 'Other');
      return;
    }
  }
  await countReferrer(env, source);
}

export async function arrivalPage(
  request: Request,
  env: Env,
  waitUntil: ((task: Promise<void>) => void) | undefined,
  assetRequest: Request,
) {
  const asset = await env.ASSETS.fetch(assetRequest);
  const params = new URL(request.url).searchParams;
  if (
    asset.status !== 200 ||
    !documentLoad(request) ||
    params.has('oauth') ||
    params.has('email') ||
    params.has('visit') ||
    params.get('from') === 'info'
  ) {
    return asset;
  }
  const task = recordSiteMetric(env, request.headers.get('CF-Connecting-IP'), {
    kind: 'arrival',
    referrer: request.headers.get('Referer'),
  }).catch(() => {
    console.warn('Referral metrics unavailable');
  });
  if (waitUntil) {
    waitUntil(task);
  } else {
    await task;
  }
  return asset;
}
