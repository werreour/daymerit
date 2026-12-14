import type { Env } from '../core/types.js';
import { statsOwner } from '../models/usage.js';
import { countReferrer, sourceDomain } from '../models/referrers.js';
import { clientIpKey } from './middlewares/rate-limit.js';

async function recordNavigation(request: Request, env: Env) {
  const limit = await env.RL_BURST_20M.limit({ key: `daymerit:arrival:${clientIpKey(request)}` });
  if (limit.success) {
    const source = sourceDomain(request.headers.get('Referer'), new URL(request.url).hostname);
    await countReferrer(env, source);
  }
}

export async function arrivalPage(
  request: Request,
  env: Env,
  waitUntil?: (task: Promise<void>) => void,
  assetRequest = request,
) {
  const asset = await env.ASSETS.fetch(assetRequest);
  const headers = request.headers;
  const url = new URL(request.url);
  // Shell precaching, speculative fetches and redirects are not page loads.
  if (
    !statsOwner(env) ||
    request.method !== 'GET' ||
    asset.status !== 200 ||
    headers.get('Sec-Fetch-Mode') !== 'navigate' ||
    headers.get('Sec-Fetch-Dest') !== 'document' ||
    headers.get('Sec-Fetch-Site') === 'same-origin' ||
    url.searchParams.has('oauth') ||
    url.searchParams.has('email') ||
    (url.pathname !== '/landing' && url.searchParams.has('visit')) ||
    headers.has('Purpose') ||
    headers.has('Sec-Purpose')
  ) {
    return asset;
  }
  const task = recordNavigation(request, env).catch(() => {
    console.warn('Referral metrics unavailable');
  });
  if (waitUntil) {
    waitUntil(task);
  } else {
    await task;
  }
  return asset;
}
