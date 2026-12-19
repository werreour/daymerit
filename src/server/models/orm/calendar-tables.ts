import { createdAt } from './dates.js';
import { users } from './account-tables.js';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const events = sqliteTable(
  'events',
  {
    id: text().notNull(),
    date: text().notNull(),
    time: text().notNull(),
    title: text().notNull(),
    points: integer().notNull(),
    context: text().notNull().default(''),
    description: text().notNull().default(''),
    version: integer().notNull().default(1),
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    created_at: createdAt(),
    updated_at: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.id] })],
);
export const userRubrics = sqliteTable('user_rubrics', {
  user_id: text().primaryKey().notNull(),
  document: text().notNull(),
  version: integer().notNull().default(1),
  updated_at: createdAt(),
});
export const userDailySummaries = sqliteTable(
  'user_daily_summaries',
  {
    user_id: text().notNull(),
    date: text().notNull(),
    points: integer().notNull(),
    count: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.date] })],
);
export const calendarMonths = sqliteTable(
  'calendar_months',
  {
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    month: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.month] })],
);
