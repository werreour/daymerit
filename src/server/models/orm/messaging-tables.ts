import { users } from './account-tables.js';
import type { Messenger } from '../../core/messenger.js';
import { databaseNow } from './dates.js';
import {
  foreignKey,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';

export const messengerDeliveries = sqliteTable(
  'messenger_deliveries',
  {
    id: text().primaryKey().notNull(),
    provider: text().$type<Messenger>(),
    external_key: text().notNull(),
    status: text({ enum: ['received', 'processing', 'done', 'failed', 'rejected'] })
      .notNull()
      .default('received'),
    attempts: integer().notNull().default(0),
    lease_until: integer().notNull().default(0),
    updated_at: integer().notNull(),
    rate_admitted: integer().notNull().default(0),
  },
  (table) => [unique().on(table.provider, table.external_key)],
);
export const scoringWork = sqliteTable('scoring_work', {
  sequence: integer().primaryKey({ autoIncrement: true }),
  delivery_id: text()
    .notNull()
    .unique()
    .references(() => messengerDeliveries.id),
  provider: text().$type<Messenger>().notNull(),
  generation: text().notNull(),
  user_id: text(),
  sender_id: text(),
  payload: text(),
  wake_after: integer().notNull(),
  recoveries: integer().notNull().default(0),
  created_at: integer().notNull(),
  completed_at: integer(),
});
export const messengerIntroductions = sqliteTable(
  'messenger_introductions',
  {
    user_id: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text({ enum: ['telegram', 'whatsapp', 'discord'] }).notNull(),
    turn_id: text().notNull(),
    answer_id: text(),
    decision: text({ enum: ['confirm', 'cancel', 'replace', 'expired'] }),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.provider] })],
);
export const botThreads = sqliteTable('bot_threads', {
  is_empty: integer({ mode: 'boolean' }).notNull().default(true),
  id: text().primaryKey().notNull(),
  chat_id: text().notNull(),
  language: text().notNull(),
  summary: text().notNull().default(''),
  updated_at: integer().notNull().default(databaseNow),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
});
export const botTurns = sqliteTable('bot_turns', {
  completed_at: integer(),
  sequence: integer().primaryKey({ autoIncrement: true }),
  channel: text().$type<Messenger | 'shortcuts'>().notNull(),
  delivery_id: text()
    .unique()
    .references(() => messengerDeliveries.id),
  keyed_shortcut: integer({ mode: 'boolean' }).notNull().default(false),
  id: text().unique().notNull(),
  chat_id: text().notNull(),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  user_text: text().notNull(),
  state: text().notNull().default('[]'),
  reply: text(),
  delivered: integer().notNull().default(0),
  created_at: integer().notNull().default(databaseNow),
  thread_id: text(),
  routing: text(),
  memory_saved: integer().notNull().default(0),
});
export const botOperations = sqliteTable(
  'bot_operations',
  {
    user_id: text().notNull(),
    operation: text().notNull(),
    turn_id: text().notNull(),
    id: text().primaryKey().notNull(),
    arguments: text().notNull(),
    result: text().notNull(),
    created_at: integer().notNull().default(databaseNow),
  },
  (table) => [
    foreignKey({
      columns: [table.user_id, table.turn_id],
      foreignColumns: [botTurns.user_id, botTurns.id],
    }).onDelete('cascade'),
  ],
);
