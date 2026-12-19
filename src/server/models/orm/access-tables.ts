import { createdAt } from './dates.js';
import { users } from './account-tables.js';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const oauthClients = sqliteTable('oauth_clients', {
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  redirect_uris: text().notNull(),
  created_at: integer().notNull(),
});
export const oauthGrants = sqliteTable('oauth_grants', {
  id: text().primaryKey().notNull(),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  client_id: text().notNull(),
  scope: text().notNull(),
  resource: text().notNull(),
  created_at: integer().notNull(),
  revoked: integer().notNull().default(0),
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
export const oauthTokens = sqliteTable('oauth_tokens', {
  hash: text().primaryKey().notNull(),
  grant_id: text()
    .notNull()
    .references(() => oauthGrants.id, { onDelete: 'cascade' }),
  kind: text().notNull(),
  expires_at: integer().notNull(),
  used: integer().notNull().default(0),
});
export const legacyMcpTokens = sqliteTable('mcp_tokens', {
  id: text().primaryKey().notNull(),
  user_id: text().notNull(),
  token_hash: text().notNull().unique(),
  name: text().notNull(),
  created_at: createdAt(),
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
export const shortcutLeases = sqliteTable('shortcut_leases', {
  user_id: text()
    .primaryKey()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  claim_id: text().notNull(),
  deadline: integer().notNull(),
});
export const expiredShortcutKeys = sqliteTable('expired_shortcut_keys', {
  id: text().primaryKey().notNull(),
  user_id: text()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
});
export const requestLimits = sqliteTable('request_limits', {
  key: text().primaryKey().notNull(),
  count: integer().notNull(),
  reset_at: integer().notNull(),
});
export const previewRelease = sqliteTable('preview_release', {
  id: integer().primaryKey(),
  generation: text().notNull(),
});
