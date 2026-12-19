import { z } from 'zod';
import { databaseTotals, workerTotals, type CloudflareStats } from '../../shared/cloudflare.js';
import { periodStart, type Period } from '../../shared/stats.js';
import { readBoundedBytes } from '../../shared/bytes.js';
import type { StatsEnv } from './env.js';

type AnalyticsEnv = Pick<
  StatsEnv,
  | 'CF_ANALYTICS_API_TOKEN'
  | 'CF_ANALYTICS_ACCOUNT_ID'
  | 'CF_ANALYTICS_WORKER'
  | 'CF_ANALYTICS_DATABASE_ID'
  | 'analyticsFetch'
>;
const envelope = z.object({
  errors: z.array(z.unknown()).max(0).nullish(),
  data: z.object({ viewer: z.object({ accounts: z.array(z.unknown()).length(1) }) }),
});

async function query(
  env: AnalyticsEnv,
  query: string,
  variables: Record<string, string | undefined>,
) {
  const response = await (env.analyticsFetch ?? fetch)(
    'https://api.cloudflare.com/client/v4/graphql',
    {
      method: 'POST',
      // workerd supports manual redirects. Reject 3xx below without forwarding the token.
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${env.CF_ANALYTICS_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        query,
        variables: { account: env.CF_ANALYTICS_ACCOUNT_ID, ...variables },
      }),
    },
  );
  if (!response.ok || !response.body) {
    throw Error('Analytics unavailable');
  }
  const bytes = await readBoundedBytes(response.body.getReader(), 64000, () =>
    Error('Oversized report'),
  );
  return envelope.parse(JSON.parse(new TextDecoder().decode(bytes))).data.viewer.accounts[0];
}

const sumRows = <T extends z.ZodType>(sum: T) => z.array(z.object({ sum })).max(1);
const byDate = z.object({ date: z.iso.date() });
function dailyRows<T extends z.ZodType>(sum: T) {
  return z
    .array(z.object({ dimensions: byDate, sum }))
    .max(30)
    .default([]);
}
async function database(env: AnalyticsEnv, start: string, end: string) {
  const filter = 'date_geq: $start, date_leq: $end, databaseId: $databaseId';
  const result = await query(
    env,
    `query Database($account: string!, $databaseId: string!, $start: Date!, $end: Date!) {
      viewer { accounts(filter: { accountTag: $account }) {
        usage: d1AnalyticsAdaptiveGroups(limit: 1, filter: {${filter}}) {
          sum { rowsRead rowsWritten readQueries writeQueries }
        }
        dailyDb: d1AnalyticsAdaptiveGroups(limit: 30, filter: {${filter}}) {
          dimensions { date } sum { rowsRead rowsWritten }
        }
        storage: d1StorageAdaptiveGroups(limit: 1, filter: {${filter}}) { max { databaseSizeBytes } }
      } }
    }`,
    { databaseId: env.CF_ANALYTICS_DATABASE_ID, start, end },
  );
  const { usage, storage, dailyDb } = z
    .object({
      usage: sumRows(databaseTotals.omit({ peakBytes: true, daily: true })),
      dailyDb: dailyRows(databaseTotals.pick({ rowsRead: true, rowsWritten: true })),
      storage: z.array(z.object({ max: z.object({ databaseSizeBytes: z.number() }) })).max(1),
    })
    .parse(result);
  return databaseTotals.parse({
    ...(usage[0]?.sum ?? { rowsRead: 0, rowsWritten: 0, readQueries: 0, writeQueries: 0 }),
    daily: dailyDb.map(({ dimensions, sum }) => ({ day: dimensions.date, ...sum })),
    peakBytes: storage[0]?.max.databaseSizeBytes ?? null,
  });
}

async function worker(env: AnalyticsEnv, start: string, end: string) {
  const filter = 'scriptName: $scriptName, datetime_geq: $start, datetime_leq: $end';
  const result = await query(
    env,
    `query Worker($account: string!, $scriptName: string!, $start: Time!, $end: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        worker: workersInvocationsAdaptive(limit: 1, filter: {${filter}}) { sum { requests errors } }
        dailyWorker: workersInvocationsAdaptive(limit: 30, filter: {${filter}}) {
          dimensions { date } sum { requests errors }
        }
      } }
    }`,
    { scriptName: env.CF_ANALYTICS_WORKER, start: `${start}T00:00:00Z`, end },
  );
  const totals = workerTotals.omit({ daily: true });
  const rows = z.object({ worker: sumRows(totals), dailyWorker: dailyRows(totals) }).parse(result);
  return workerTotals.parse({
    ...(rows.worker[0]?.sum ?? { requests: 0, errors: 0 }),
    daily: rows.dailyWorker.map(({ dimensions, sum }) => ({ day: dimensions.date, ...sum })),
  });
}

// Each dataset can have different availability. Never expose upstream errors, IDs or headers.
export async function readCloudflare(env: AnalyticsEnv, period: Period): Promise<CloudflareStats> {
  if (
    !env.CF_ANALYTICS_API_TOKEN ||
    env.CF_ANALYTICS_API_TOKEN === 'disabled' ||
    !env.CF_ANALYTICS_ACCOUNT_ID ||
    !env.CF_ANALYTICS_WORKER ||
    !env.CF_ANALYTICS_DATABASE_ID
  ) {
    return {
      configured: false,
      database: null,
      worker: null,
    };
  }
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const start = periodStart(today, period);
  const [db, invocations] = await Promise.all([
    database(env, start, today).catch(() => null),
    worker(env, start, now).catch(() => null),
  ]);
  return {
    configured: true,
    database: db,
    worker: invocations,
  };
}
