import { users } from './account-tables.js';
import { channels } from '../../../shared/stats.js';
import { sql } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const dailyUsage = sqliteTable(
  'daily_usage',
  {
    day: text()
      .notNull()
      .default(sql`CURRENT_DATE`),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    channel: text({ enum: channels }).notNull(),
    did_read: integer().notNull().default(0),
    additions: integer().notNull().default(0),
    usd_ticks: integer().notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.user_id, table.channel] })],
);
export const dailyCampaigns = sqliteTable(
  'daily_campaigns',
  {
    day: text().notNull(),
    tag: text().notNull(),
    views: integer().notNull(),
    signups: integer().notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.tag] })],
);
export const dailyReferrers = sqliteTable(
  'daily_referrers',
  {
    day: text()
      .notNull()
      .default(sql`CURRENT_DATE`),
    source: text().notNull(),
    hits: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.source] })],
);
export const campaignVisits = sqliteTable('campaign_visits', {
  digest: text().primaryKey().notNull(),
  day: text()
    .notNull()
    .default(sql`CURRENT_DATE`),
  tag: text().notNull(),
  converted: integer().notNull().default(0),
  expires_at: integer().notNull(),
});
