import type * as z from 'zod';
import type { campaignVisit } from './campaign.js';

export type SiteMetric =
  | { kind: 'arrival'; referrer: string | null }
  | { kind: 'campaign'; visit: z.infer<typeof campaignVisit> };

export interface SiteMetrics {
  record(ip: string | null, metric: SiteMetric): Promise<void>;
}

export function documentLoad(request: Request) {
  const headers = request.headers;
  return (
    request.method === 'GET' &&
    headers.get('Sec-Fetch-Mode') === 'navigate' &&
    headers.get('Sec-Fetch-Dest') === 'document' &&
    headers.get('Sec-Fetch-Site') !== 'same-origin' &&
    !headers.has('Purpose') &&
    !headers.has('Sec-Purpose')
  );
}
