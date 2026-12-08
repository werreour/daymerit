import { drizzle } from 'drizzle-orm/d1';
import type { Env } from './types.js';
import * as schema from './database-schema.js';

// D1 provides atomic batches, not interactive SQL transactions. Keep dependent
// writes in a single batch and retain the existing Wrangler SQL migrations.
export const database = (env: Pick<Env, 'DB'>) => drizzle(env.DB, { schema });
