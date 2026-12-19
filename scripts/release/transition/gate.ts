// Only the one-time transition bundle imports this code. Admission and the
// cutover use the same primary database. The old work marker and the schema
// check are one write, so neither can pass the other between read and write.
// These markers use the old schema's seconds and D1's migration ledger.
// Keep them independent of the current millisecond-based Drizzle mappings.
export const lastMigration = '0051_session_applications.sql';
export const marker = 'upgrade-flight:';

export async function duringUpgrade<T>(
  db: D1Database,
  previous: () => Promise<T>,
  current: () => Promise<T>,
) {
  const release = await enterPrevious(db);
  if (!release) {
    return current();
  }
  try {
    return await previous();
  } finally {
    await release();
  }
}

// Static files need the correct generation but never hold up a migration.
export async function previousSchema(db: D1Database) {
  const migrated = await db
    .prepare('SELECT 1 FROM d1_migrations WHERE name=?')
    .bind(lastMigration)
    .first();
  return !migrated;
}

export async function enterPrevious(db: D1Database, kind: 'http' | 'background' = 'background') {
  const leaseSeconds = kind === 'http' ? 60 : 20 * 60;
  const key = `${marker}${crypto.randomUUID()}`;
  const lease = await db
    .prepare(
      `INSERT INTO request_limits(key,count,reset_at)
    SELECT ?,1,unixepoch()+?
    WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name=?)
    RETURNING key`,
    )
    .bind(key, leaseSeconds, lastMigration)
    .first();
  if (!lease) {
    return null;
  }
  // Renew at one quarter of the lifetime, including deferred HTTP work.
  const renewal = setInterval(
    () => {
      void db
        .prepare('UPDATE request_limits SET reset_at=unixepoch()+? WHERE key=?')
        .bind(leaseSeconds, key)
        .run()
        .catch(() => console.warn('Upgrade lease renewal failed'));
    },
    (leaseSeconds * 1000) / 4,
  );
  return async () => {
    clearInterval(renewal);
    const remove = () => db.prepare('DELETE FROM request_limits WHERE key=?').bind(key).run();
    try {
      await remove();
    } catch {
      // Idempotent even if the previous delete completed without a response.
      await remove();
    }
  };
}
