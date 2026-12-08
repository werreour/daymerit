import type { SQLWrapper } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { SQLiteAsyncDialect } from 'drizzle-orm/sqlite-core';
import type { Env } from '../../core/types.js';
import * as schema from './schema.js';

const sqliteDialect = new SQLiteAsyncDialect();

// D1 provides atomic batches, not interactive SQL transactions. Keep dependent
// writes in a single batch and retain the existing Wrangler SQL migrations.
export const database = (env: Pick<Env, 'DB'>) => drizzle(env.DB, { schema });

export function prepareSql(env: Pick<Env, 'DB'>, query: SQLWrapper): D1PreparedStatement {
  const { sql: text, params } = sqliteDialect.sqlToQuery(query.getSQL());
  return env.DB.prepare(text).bind(...params);
}
