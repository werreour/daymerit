import { createdAt } from './dates.js';
import type { CalendarFormat } from '../../../shared/calendar-format.js';
import { THEMES } from '../../../shared/theme.js';
import { integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text().primaryKey().notNull(),
  // Private namespace for pre-cutover idempotency keys and hashed quotas.
  replay_scope: text().unique(),
  language: text().notNull().default('en'),
  time_zone: text(),
  date_format: text().$type<CalendarFormat['date']>(),
  time_format: text().$type<CalendarFormat['time']>(),
  week_start: text().$type<CalendarFormat['weekStart']>(),
  calendar_revision: integer().notNull().default(1),
  target_period: text({ enum: ['day', 'week', 'month'] }),
  target_hundredths: integer(),
  voice_language: text(),
  created_at: createdAt(),
  theme: text({ enum: THEMES }),
  terms_accepted: integer({ mode: 'boolean' }).notNull().default(false),
  service: integer({ mode: 'boolean' }).notNull().default(false),
});
export const accountEmails = sqliteTable('account_emails', {
  user_id: text().primaryKey().notNull(),
  email: text().notNull().unique(),
  password_hash: text().notNull(),
  salt: text().notNull(),
  created_at: integer().notNull(),
  verified_at: integer(),
  password_scheme: text().notNull(),
});
// Migration 0008. Legacy tokens still protect an account from automatic removal.
export const linkedAccounts = sqliteTable(
  'linked_accounts',
  {
    provider: text().notNull(),
    provider_id: text().notNull(),
    user_id: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.provider_id] }),
    unique().on(table.user_id, table.provider),
  ],
);
