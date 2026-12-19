import assert from 'node:assert/strict';
import { eq, getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, test } from 'vitest';
import { database } from '../../src/server/models/orm/client.js';
import * as schema from '../../src/server/models/orm/schema.js';
import { database as fixture } from '../database.js';

describe('database schema and Drizzle ORM', () => {
  const handles: { close(): void }[] = [];

  afterEach(() => {
    while (handles.length) {
      handles.pop()?.close();
    }
  });

  function openDb() {
    const created = fixture();
    handles.push(created.sqlite);
    return { ...created, db: database({ DB: created.DB }) };
  }

  test('Drizzle table definitions match additive SQLite migrations', () => {
    const { sqlite } = openDb();
    const tables = Object.values(schema);
    assert.deepEqual(
      tables.map((table) => getTableName(table)).sort(),
      sqlite
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
        )
        .all()
        .map((row) => row.name),
    );
    for (const table of tables) {
      const columns = sqlite.prepare('SELECT * FROM pragma_table_info(?)').all(getTableName(table));
      const { columns: mapped, primaryKeys } = getTableConfig(table);
      const primary = primaryKeys
        .flatMap((key) => key.columns)
        .concat(mapped.filter((c) => c.primary));
      assert.deepEqual(
        primary.map((c) => c.name),
        columns
          .filter((c) => c.pk)
          .sort((a, b) => Number(a.pk) - Number(b.pk))
          .map((c) => c.name),
        getTableName(table),
      );
      assert.deepEqual(mapped.map((c) => c.name).sort(), columns.map((c) => c.name).sort());
      for (const column of mapped) {
        const stored = columns.find((c) => c.name === column.name);
        const name = `${getTableName(table)}.${column.name}`;
        assert.equal(column.getSQLType().toUpperCase(), stored?.type, name);
        assert.equal(column.default !== undefined, stored?.dflt_value !== null, name);
        // SQLite reports notnull=0 for an INTEGER PRIMARY KEY rowid alias.
        const rowId =
          stored?.type === 'INTEGER' && stored.pk === 1 && columns.filter((c) => c.pk).length === 1;
        assert.equal(
          column.notNull,
          rowId || Boolean(stored?.notnull),
          `${getTableName(table)}.${column.name}`,
        );
      }
    }
  });

  test('inserts default language and rolls back D1 batch on later failure', async () => {
    const { db } = openDb();
    await db.insert(schema.users).values({ id: 'schema-user' });
    assert.equal(
      (await db.select().from(schema.users).where(eq(schema.users.id, 'schema-user')).get())
        ?.language,
      'en',
    );
    await assert.rejects(
      db.batch([
        db.insert(schema.users).values({ id: 'rolled-back' }),
        db.insert(schema.users).values({ id: 'schema-user' }),
      ]),
    );
    assert.equal(
      await db.select().from(schema.users).where(eq(schema.users.id, 'rolled-back')).get(),
      undefined,
    );
  });

  test('rejects unknown theme values at the storage boundary', () => {
    const { sqlite } = openDb();
    assert.throws(
      () => sqlite.prepare('INSERT INTO users (id, theme) VALUES (?, ?)').run('theme-user', 'blue'),
      /CHECK constraint failed/,
    );
  });
});
