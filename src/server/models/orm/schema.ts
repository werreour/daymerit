import type { CalendarFormat } from '../../../shared/calendar-format.js';
import { channels } from '../../../shared/stats.js';
import { sql } from 'drizzle-orm';
import { integer, primaryKey, real, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { THEMES } from '../../../shared/theme.js';

const createdAt = () =>
  text()
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`);
export const users = sqliteTable('users', {
  id: text().primaryKey().notNull(),
  language: text().notNull().default('en'),
  time_zone: text(),
  calendar_format: text({ mode: 'json' }).$type<CalendarFormat>(),
  voice_language: text(),
  created_at: createdAt(),
  theme: text({ enum: THEMES }),
  terms_accepted: integer({ mode: 'boolean' }).notNull().default(false),
  service: integer({ mode: 'boolean' }).notNull().default(false),
});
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
export const userTargets = sqliteTable('user_targets', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  period: text().notNull(),
  points: real().notNull(),
});
export const shortcutTokens = sqliteTable('shortcut_tokens', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  token_hash: text().notNull().unique(),
  created_at: integer().notNull(),
  last_used_at: integer(),
});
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
    user_id: text().notNull().default('legacy'),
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
export const userRevisions = sqliteTable('user_revisions', {
  user_id: text().primaryKey().notNull(),
  version: integer().notNull().default(1),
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
export const userMonthlySummaries = sqliteTable(
  'user_monthly_summaries',
  {
    user_id: text().notNull(),
    month: text().notNull(),
    points: integer().notNull(),
    count: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.user_id, table.month] })],
);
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
  user_id: text().references(() => users.id, { onDelete: 'cascade' }),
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
// Migration 0008. Legacy tokens still protect an account from automatic removal.
export const legacyMcpTokens = sqliteTable('mcp_tokens', {
  id: text().primaryKey().notNull(),
  user_id: text().notNull(),
  token_hash: text().notNull().unique(),
  name: text().notNull(),
  created_at: createdAt(),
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
  completed_at: integer(),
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
export const emailChallenges = sqliteTable('email_challenges', {
  visit_digest: text(),
  source_email: text(),
  hash: text().primaryKey().notNull(),
  purpose: text().notNull(),
  email: text().notNull(),
  user_id: text(),
  language: text().notNull(),
  expires_at: integer().notNull(),
  created_at: integer().notNull(),
  used_at: integer(),
  password_salt: text(),
});
export const localEmailPreview = sqliteTable('local_email_preview', {
  id: text().primaryKey().notNull(),
  recipient: text().notNull(),
  subject: text().notNull(),
  text: text().notNull(),
  created_at: integer().notNull(),
});
export const oauthClients = sqliteTable('oauth_clients', {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  redirect_uris: text().notNull(),
  created_at: integer().notNull(),
});
export const oauthCodes = sqliteTable('oauth_codes', {
  hash: text().primaryKey().notNull(),
  user_id: text().notNull(),
  client_id: text().notNull(),
  redirect_uri: text().notNull(),
  challenge: text().notNull(),
  scope: text().notNull(),
  resource: text().notNull(),
  expires_at: integer().notNull(),
  used: integer().notNull().default(0),
});
export const oauthGrants = sqliteTable('oauth_grants', {
  id: text().primaryKey().notNull(),
  user_id: text().notNull(),
  client_id: text().notNull(),
  scope: text().notNull(),
  resource: text().notNull(),
  created_at: integer().notNull(),
  revoked: integer().notNull().default(0),
});
export const oauthTokens = sqliteTable('oauth_tokens', {
  hash: text().primaryKey().notNull(),
  grant_id: text().notNull(),
  kind: text().notNull(),
  expires_at: integer().notNull(),
  used: integer().notNull().default(0),
});
export const botOperations = sqliteTable('bot_operations', {
  turn_id: text(),
  id: text().primaryKey().notNull(),
  arguments: text().notNull(),
  result: text().notNull(),
  created_at: createdAt(),
});
export const telegramDeliveries = sqliteTable(
  'telegram_deliveries',
  {
    // Migration 0006 omits NOT NULL on INTEGER PRIMARY KEY, so SQLite reports notnull=0.
    update_id: integer(),
    status: text().notNull().default('processing'),
    attempts: integer().notNull().default(1),
    lease_until: integer().notNull(),
    updated_at: integer().notNull(),
    rate_admitted: integer().notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.update_id] })],
);

export const mailJobs = sqliteTable('mail_jobs', {
  visit_digest: text(),
  id: text().primaryKey().notNull(),
  kind: text({
    enum: [
      'register',
      'reset',
      'attach',
      'change_email',
      'approve_change',
      'approve_removal',
      'changed',
      'removed',
      'deleted',
    ],
  }).notNull(),
  email: text().notNull(),
  language: text().notNull(),
  user_id: text(),
  source_email: text(),
  generation: text().notNull(),
  created_at: integer().notNull(),
  expires_at: integer().notNull(),
  lease_until: integer().notNull().default(0),
  attempts: integer().notNull().default(0),
  dispatched: integer().notNull().default(0),
});
export const identityApprovals = sqliteTable('identity_approvals', {
  id: text().primaryKey().notNull(),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  cookie_hash: text()
    .notNull()
    .references(() => browserSessions.cookie_hash, { onDelete: 'cascade' }),
  email: text().notNull(),
  target: text(),
  expires_at: integer().notNull(),
  attempts: integer().notNull().default(0),
});

export const telegramIntroductions = sqliteTable('telegram_introductions', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  turn_id: text().notNull(),
  answer_id: text(),
  decision: text({ enum: ['confirm', 'cancel', 'replace', 'expired'] }),
});

export const discordIntroductions = sqliteTable('discord_introductions', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  turn_id: text().notNull(),
  answer_id: text(),
  decision: text({ enum: ['confirm', 'cancel', 'replace', 'expired'] }),
});

export const whatsappIntroductions = sqliteTable('whatsapp_introductions', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  turn_id: text().notNull(),
  answer_id: text(),
  decision: text({ enum: ['confirm', 'cancel', 'replace', 'expired'] }),
});

export const whatsappMessages = sqliteTable('whatsapp_messages', {
  sequence: integer().primaryKey({ autoIncrement: true }),
  digest: text().notNull().unique(),
});
