import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ReleaseError } from '../installation.js';
import { lastMigration, marker } from './gate.js';

export function transitionState(applied: string[]) {
  // The publish job checks out the same pinned revision as the package.
  // Never replay a missing migration underneath an already converted schema.
  const history = readdirSync(new URL('../../../migrations/', import.meta.url))
    .filter((name) => name.endsWith('.sql') && name <= lastMigration)
    .sort();
  const firstGap = history.findIndex((name) => !applied.includes(name));
  if (firstGap === -1) {
    return 'current';
  }
  if (
    history.slice(firstGap).some((name) => applied.includes(name)) ||
    applied.some((name) => name >= '0040' && /^\d{4}_/.test(name))
  ) {
    throw new ReleaseError(
      'Partial conversion detected. Check migration history and recovery before retrying.',
    );
  }
  if (!applied.includes('0034_discord.sql')) {
    throw new ReleaseError('Upgrade the existing installation through 0034 before conversion.');
  }
  return 'previous';
}

export class UpgradeInProgress extends ReleaseError {
  constructor() {
    super('Legacy work still active. Let requests and pending mail finish before retrying.');
  }
}

// Only report known schema checks. D1 may include statement text or
// values in its error messages, so never log the raw response.
const checks = [
  'incomplete_handoff',
  'missing_receipt_parent',
  'unresolved_initial_state',
  'reporting_owner_missing',
  'pending_work.provider',
  'owned_receipts.turn_id',
  'owned_receipts.user_id',
  'turns.channel',
  'messenger_deliveries.external_key',
  'FOREIGN KEY constraint failed',
  'NOT NULL constraint failed',
  'UNIQUE constraint failed',
  'CHECK constraint failed',
  'no such table',
  'no such column',
  'too many SQL statements',
  'too many SQL variables',
  'too big',
  'syntax error',
  'SQLITE_BUSY',
];

export function conversionError(status: number, message: string) {
  const reason = checks.find((check) => message.includes(check));
  return new ReleaseError(`D1 conversion failed (HTTP ${status}, ${reason ?? 'unclassified'}).`);
}

// Retry only the named precondition, before any migration can run. Never
// replay a query on a network timeout or an ambiguous database response.
export async function whenIdle(submit: () => Promise<unknown>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await submit();
    } catch (error) {
      if (!(error instanceof UpgradeInProgress) || attempt >= 5) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt + Math.random() * 250));
    }
  }
}

// Submit as a single D1 query, just as Wrangler applies one migration. Record
// all original migration names in that same transaction. An active old reader
// aborts the transaction instead of blocking new traffic or replaying writes.
export function cutoverSql(root: string) {
  const files = readdirSync(root)
    .filter((name) => name >= '0040' && name <= lastMigration)
    .sort();
  if (
    files.length !== 12 ||
    files.at(-1) !== lastMigration ||
    files.some(
      (file, i) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(file) || Number(file.slice(0, 4)) !== 40 + i,
    )
  ) {
    throw new ReleaseError('Incomplete conversion migration set.');
  }
  const sql = [
    'CREATE TABLE check_quiescence (idle INTEGER NOT NULL CONSTRAINT upgrade_in_progress CHECK(idle=1));',
    `INSERT INTO check_quiescence SELECT NOT EXISTS(
      SELECT 1 FROM request_limits WHERE key GLOB '${marker}*' AND reset_at>unixepoch());`,
    // Legacy reset and registration jobs omit the account. Let the old
    // consumer finish them instead of inferring ownership from an address.
    `INSERT INTO check_quiescence SELECT NOT EXISTS(
      SELECT 1 FROM mail_jobs WHERE user_id IS NULL AND kind IN ('reset','register')
      AND expires_at>unixepoch());`,
    'DROP TABLE check_quiescence;',
    readFileSync(new URL('./cleanup.sql', import.meta.url), 'utf8'),
    ...files.flatMap((file) => [
      readFileSync(join(root, file), 'utf8'),
      file.startsWith('0048_')
        ? readFileSync(new URL('./requests.sql', import.meta.url), 'utf8')
        : '',
      `INSERT INTO d1_migrations(name) VALUES('${file}');`,
    ]),
  ].join('\n');
  if (Buffer.byteLength(sql) > 100000) {
    throw new ReleaseError('Conversion exceeds the single-query size limit.');
  }
  return sql;
}
