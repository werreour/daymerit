import { users } from './account-tables.js';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const browserSessions = sqliteTable('browser_sessions', {
  application: text({ enum: ['app', 'stats'] })
    .notNull()
    .default('app'),
  cookie_hash: text().primaryKey().notNull(),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  auth_method: text().notNull(),
  sender_id: text(),
  created_at: integer().notNull(),
  approved_at: integer().notNull(),
  expires_at: integer().notNull(),
});
export const authRequests = sqliteTable('auth_requests', {
  application: text({ enum: ['app', 'stats'] })
    .notNull()
    .default('app'),
  request_hash: text().primaryKey().notNull(),
  status: text().notNull().default('pending'),
  pending_until: integer().notNull(),
  expires_at: integer().notNull(),
  created_at: integer().notNull(),
  approved_at: integer(),
  sender_id: text(),
  metadata: text().notNull().default('{}'),
  user_id: text(),
  purpose: text().notNull().default('login'),
  target_user_id: text(),
  provider: text().notNull(),
  cookie_hash: text().unique(),
  session_hash: text(),
  merge_owner: text(),
  choice: text(),
  proof: text(),
  claim_id: text().unique(),
  visit_digest: text(),
  calendar_conflict: integer().notNull().default(0),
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
export const localEmailPreview = sqliteTable('local_email_preview', {
  id: text().primaryKey().notNull(),
  recipient: text().notNull(),
  subject: text().notNull(),
  text: text().notNull(),
  created_at: integer().notNull(),
});
