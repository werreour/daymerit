import { campaignTag, campaignStep } from './campaign.js';
import * as z from 'zod';

export const statsAccountId = z.templateLiteral(['acct_', z.uuid()]);
export const periodSchema = z.enum(['1', '7', '30']);
export type Period = z.infer<typeof periodSchema>;
export const periodLabel = { '1': 'Today', '7': 'Last 7 days', '30': 'Last 30 days' };
export function periodStart(today: string, period: Period) {
  return new Date(Date.parse(today) - (Number(period) - 1) * 86400000).toISOString().slice(0, 10);
}
export const channels = ['web', 'telegram', 'whatsapp', 'discord', 'mcp', 'shortcuts'] as const;
export type Channel = (typeof channels)[number];
const count = z.int().nonnegative();
const channelStats = z.object({
  day: z.iso.date(),
  channel: z.enum(channels),
  active: count,
  readers: count,
  creators: count,
  additions: count,
});
const dailyStats = z.object({ day: z.iso.date(), active: count });
export const serviceStats = z.object({
  campaigns: z.array(
    z.object({
      tag: campaignTag,
      views: count,
      signups: count,
      steps: z.partialRecord(campaignStep, count).optional(),
    }),
  ),
  period: periodSchema,
  active: count,
  totals: z.array(channelStats.omit({ day: true })),
  accounts: count,
  services: count,
  today: z.iso.date(),
  days: z.array(dailyStats),
  breakdown: z.array(channelStats),
  referrers: z.object({
    total: count,
    sources: z.array(z.object({ name: z.string().max(253), count })).max(5),
  }),
  totalUsd: z.number().nonnegative(),
  topUsd: z.array(z.number().positive()).max(3),
});
export type ServiceStats = z.infer<typeof serviceStats>;
export function channelRows(stats: ServiceStats, day?: string) {
  const rows = day ? stats.breakdown.filter((row) => row.day === day) : stats.totals;
  return channels.map(
    (channel) =>
      rows.find((row) => row.channel === channel) ?? {
        day,
        channel,
        active: 0,
        readers: 0,
        creators: 0,
        additions: 0,
      },
  );
}
export function formatUsd(amount: number) {
  return amount < 0.0001 ? '<$0.0001' : `$${amount.toFixed(4)}`;
}

export function channelName(channel: Channel) {
  return {
    web: 'Web',
    mcp: 'MCP',
    telegram: 'Telegram',
    whatsapp: 'WhatsApp',
    discord: 'Discord',
    shortcuts: 'Siri / Shortcuts',
  }[channel];
}
export function statsRange(today: string) {
  const end = Date.parse(today);
  return Array.from({ length: 30 }, (_, i) =>
    new Date(end - (29 - i) * 86400000).toISOString().slice(0, 10),
  );
}
