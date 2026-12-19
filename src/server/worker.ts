import calendar from './fonts/calendar-cjk.ttf';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import latin from '@fontsource-variable/onest/files/onest-latin-wght-normal.woff2';
import extended from '@fontsource-variable/onest/files/onest-latin-ext-wght-normal.woff2';
import cyrillic from '@fontsource-variable/onest/files/onest-cyrillic-wght-normal.woff2';
import { warmStatisticsRenderer } from './use-cases/bot/statistics-renderer.js';

// Deliberately warm once per isolate. The first chart should not pay for
// WASM setup or the initial font and PNG probe in its delivery CPU budget.
// Keep the probe tiny because this entry also serves web and Siri requests.
await warmStatisticsRenderer(
  wasm,
  [latin, extended, cyrillic, calendar].map((bytes) => new Uint8Array(bytes)),
);

export { DiscordGateway } from './discord-gateway.js';
export { default } from './worker-handlers.js';

import { WorkerEntrypoint } from 'cloudflare:workers';
import type { SiteMetric, SiteMetrics } from '../shared/site-metrics.js';
import type { Env } from './core/types.js';
import { recordSiteMetric } from './http/arrivals.js';

// The site service binding exposes only aggregate collection, never the app's fetch handler.
export class PublicMetrics extends WorkerEntrypoint<Env> implements SiteMetrics {
  record(ip: string | null, metric: SiteMetric) {
    return recordSiteMetric(this.env, ip, metric);
  }
}
