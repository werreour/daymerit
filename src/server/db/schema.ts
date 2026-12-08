import { sql } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

const createdAt = () =>
  text()
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`);
export const users = sqliteTable('users', {
  id: text().primaryKey().notNull(),
  language: text().notNull().default('en'),
  created_at: createdAt(),
});
export const events = sqliteTable('events', {
  id: text().primaryKey().notNull(),
  date: text().notNull(),
  time: text().notNull(),
  title: text().notNull(),
  points: integer().notNull(),
  context: text().notNull().default(''),
  description: text().notNull().default(''),
  version: integer().notNull().default(1),
  user_id: text().notNull().default('legacy'),
  created_at: createdAt(),
  updated_at: createdAt(),
});
export const userRubrics = sqliteTable('user_rubrics', {
  user_id: text().primaryKey().notNull(),
  document: text().notNull(),
  version: integer().notNull().default(1),
  updated_at: createdAt(),
});
export const userRevisions = sqliteTable('user_revisions', {
  user_id: text().primaryKey().notNull(),
  version: integer().notNull().default(1),
});
export const browserSessions = sqliteTable('browser_sessions', {
  cookie_hash: text().primaryKey().notNull(),
  request_hash: text().notNull().unique(),
  status: text().notNull().default('pending'),
  pending_until: integer().notNull(),
  expires_at: integer().notNull(),
  created_at: integer().notNull(),
  approved_at: integer(),
  telegram_user_id: text(),
  metadata: text().notNull(),
  user_id: text(),
  purpose: text().notNull().default('login'),
  target_user_id: text(),
  auth_method: text().notNull().default('telegram'),
});
export const accountEmails = sqliteTable('account_emails', {
  user_id: text().primaryKey().notNull(),
  email: text().notNull().unique(),
  password_hash: text().notNull(),
  salt: text().notNull(),
  created_at: integer().notNull(),
  verified_at: integer(),
  password_scheme: text().notNull().default('legacy-scrypt'),
});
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
export const botTurns = sqliteTable('bot_turns', {
  id: text().primaryKey().notNull(),
  chat_id: text().notNull(),
  user_id: text().notNull(),
  user_text: text().notNull(),
  state: text().notNull().default('[]'),
  reply: text(),
  delivered: integer().notNull().default(0),
  created_at: createdAt(),
  thread_id: text(),
  routing: text(),
  memory_saved: integer().notNull().default(0),
});
export const botThreads = sqliteTable('bot_threads', {
  id: text().primaryKey().notNull(),
  chat_id: text().notNull(),
  language: text().notNull(),
  summary: text().notNull().default(''),
  updated_at: createdAt(),
  user_id: text().notNull().default('legacy'),
});
export const requestLimits = sqliteTable('request_limits', {
  key: text().primaryKey().notNull(),
  count: integer().notNull(),
  reset_at: integer().notNull(),
});
