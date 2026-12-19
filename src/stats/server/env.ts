import type { Env } from '../../server/core/types.js';

export interface StatsEnv extends Env {
  STATS_ACCOUNT_ID?: string;
  CF_ANALYTICS_API_TOKEN?: string;
  CF_ANALYTICS_ACCOUNT_ID?: string;
  CF_ANALYTICS_WORKER?: string;
  CF_ANALYTICS_DATABASE_ID?: string;
  analyticsFetch?: typeof fetch;
}
