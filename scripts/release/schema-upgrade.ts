import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { hash } from '../../src/server/core/crypto.js';
import { accountQuotaKeys } from '../../src/server/core/rate-policies.js';
import { ReleaseError } from './installation.js';
import type { WorkerConfig } from './worker-config.js';

const accountId = z.templateLiteral(['acct_', z.uuid()]);

// Keep the deployed owner authoritative. The operator can stage a fresh UUID
// without retrieving the old GitHub secret or looking up any account records.
export function conversionSettings(env: NodeJS.ProcessEnv) {
  const next = env.NEXT_STATS_ACCOUNT_ID?.trim();
  if (!next) {
    return env;
  }
  const previous = env.STATS_ACCOUNT_ID?.trim();
  if (!previous || !/^[1-9]\d{0,19}$/.test(previous) || !accountId.safeParse(next).success) {
    throw new ReleaseError('Expected a numeric dashboard owner and a new UUID for conversion.');
  }
  return { ...env, PREVIOUS_STATS_ACCOUNT_ID: previous, STATS_ACCOUNT_ID: next };
}

export interface UpgradeDatabase {
  execute(sql: string, params: string[]): Promise<void>;
  blocked(sql: string): Promise<boolean>;
}

export async function prepareCalendarExpansion(db: UpgradeDatabase) {
  const imprecise = await db.blocked(
    'SELECT 1 FROM user_targets WHERE points<>round(points*100)/100.0',
  );
  if (imprecise) {
    throw new ReleaseError('A calendar target cannot be represented in exact hundredths.');
  }
  // Before 0039 the event delete trigger could recreate a revision counter
  // during account removal. Keep the migration guard for any surviving calendar.
  await db.execute(
    `DELETE FROM user_revisions
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=user_revisions.user_id)
       AND NOT EXISTS (SELECT 1 FROM events WHERE user_id=user_revisions.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_daily_summaries WHERE user_id=user_revisions.user_id)
       AND NOT EXISTS (SELECT 1 FROM user_monthly_summaries WHERE user_id=user_revisions.user_id)`,
    [],
  );
}

// Bind all installation-specific values. The runner receives no records, even
// on a retry after the exclusion succeeded but the schema change failed.
export async function prepareUpgrade(db: UpgradeDatabase, env: NodeJS.ProcessEnv, botId: string) {
  const previous = env.PREVIOUS_STATS_ACCOUNT_ID?.trim();
  const next = env.STATS_ACCOUNT_ID?.trim();
  if (
    !/^[1-9]\d{0,19}$/.test(botId) ||
    (next && !accountId.safeParse(next).success) ||
    (previous && (!/^[1-9]\d{0,19}$/.test(previous) || !next))
  ) {
    throw new ReleaseError(
      'Check the verified bot ID and the reporting owner UUID before cutover.',
    );
  }
  const id = env.TUTORIAL_ACCOUNT_ID?.trim();
  const email = env.TUTORIAL_ACCOUNT_EMAIL?.trim();
  if (id || email) {
    if (
      !id ||
      !email ||
      !accountId.safeParse(id).success ||
      !z.email().safeParse(email).success ||
      id === next
    ) {
      throw new ReleaseError('Incomplete or conflicting tutorial exclusion settings.');
    }
    const keys = await Promise.all(accountQuotaKeys(id).map(hash));
    await db.execute('INSERT INTO exclude_tutorial(account,address,counters) VALUES(?,?,?)', [
      id,
      email,
      JSON.stringify(keys),
    ]);
  }
  const legacy = await db.blocked(
    "SELECT 1 FROM account_emails WHERE password_scheme IS NOT 'pbkdf2-hmac-v1'",
  );
  if (legacy) {
    throw new ReleaseError('Existing credentials require review before conversion.');
  }
  await db.execute(
    `INSERT INTO installation_upgrade(singleton,bot_id,previous_stats_id,next_stats_id)
     VALUES(1,?,NULLIF(?,''),NULLIF(?,''))
     ON CONFLICT(singleton) DO UPDATE SET bot_id=CASE WHEN
     bot_id=excluded.bot_id AND previous_stats_id IS excluded.previous_stats_id AND next_stats_id IS excluded.next_stats_id
     THEN bot_id END`,
    [botId, previous ?? '', previous ? (next ?? '') : ''],
  );
}

// Keep the verified package immutable. Wrangler discovers migrations relative
// to this temporary config and records the original file names in D1.
export async function expandSchema(
  config: WorkerConfig,
  root: string,
  apply: (path: string) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'daymerit-expand-'));
  try {
    for (const file of readdirSync(root).filter(
      (name) => /^\d{4}_\w+\.sql$/.test(name) && name < '0040',
    )) {
      copyFileSync(join(root, file), join(dir, file));
    }
    const path = resolve(dir, 'wrangler.json');
    writeFileSync(
      path,
      JSON.stringify({
        name: config.name,
        compatibility_date: config.compatibility_date,
        d1_databases: [{ ...config.d1_databases[0], migrations_dir: '.' }],
      }),
      { mode: 0o600 },
    );
    await apply(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
