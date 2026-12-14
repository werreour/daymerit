import { readCloudflare } from './cloudflare.js';
import { statsText as t } from '../../shared/stats-copy.js';
import {
  channelRows,
  channelName,
  formatUsd,
  periodLabel,
  periodSchema,
  periodStart,
} from '../../shared/stats.js';
import type { Env } from '../core/types.js';
import { isStatsTelegramOwner, readServiceStats } from '../models/usage.js';

export const statsCommand = /^\/stats(?:@\w+)?(?:\s+(1|7|30))?\s*$/i;

export async function statsMessage(env: Env, sender: string, command: string) {
  const authorized = await isStatsTelegramOwner(env, sender);
  if (!authorized) {
    return null;
  }
  const period = periodSchema.parse(statsCommand.exec(command)?.[1] ?? '30');
  const [data, cloud] = await Promise.all([
    readServiceStats(env, period),
    readCloudflare(env, period),
  ]);
  const range = `${periodStart(data.today, period)} – ${data.today}`;
  return [
    `Daymerit · ${data.today} UTC`,
    `${t('accounts')} · ${data.accounts}`,
    `${t('services')} · ${data.services}`,
    `${t('active')} · ${data.active} · ${periodLabel[period]}`,
    '',
    `${t('channel')} · ${t('readers')} / ${t('creators')} / ${t('additions')}`,
    ...channelRows(data).map(
      (row) =>
        `${channelName(row.channel, t('web'))} · ${row.readers} / ${row.creators} / ${row.additions}`,
    ),
    '',
    range,
    t('top'),
    data.topUsd.map(formatUsd).join(' · ') || t('empty'),
    '',
    `${t('links')} · ${t('views')} → ${t('signups')}`,
    ...data.campaigns.slice(0, 5).map((row) => `${row.tag} · ${row.views} → ${row.signups}`),
    ...(data.campaigns.length ? [] : [t('empty')]),
    ...(cloud.worker
      ? [`Worker · ${cloud.worker.requests} requests · ${cloud.worker.errors} errors`]
      : []),
    ...(cloud.database
      ? [`D1 · ${cloud.database.rowsRead} rows read · ${cloud.database.rowsWritten} written`]
      : []),
    '',
    '/stats 1 · /stats 7 · /stats 30',
    ...(env.PUBLIC_URL ? ['', new URL(`/stats?days=${period}`, env.PUBLIC_URL).href] : []),
  ].join('\n');
}
