import assert from 'node:assert/strict';
import { eq, getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { database } from '../src/server/db/client.js';
import * as schema from '../src/server/db/schema.js';
import { database as fixture } from './database.js';
const { DB, sqlite } = fixture();
const db = database({ DB });
// Query models must stay compatible with the real additive migration history.
for (const table of Object.values(schema)) {
  const columns = sqlite.prepare('SELECT * FROM pragma_table_info(?)').all(getTableName(table));
  const mapped = getTableConfig(table).columns;
  assert.deepEqual(mapped.map((c) => c.name).sort(), columns.map((c) => c.name).sort());
  for (const column of mapped) {
    const stored = columns.find((c) => c.name === column.name);
    assert.equal(column.notNull, Boolean(stored?.notnull), getTableName(table) + '.' + column.name);
  }
}
await db.insert(schema.users).values({ id: 'schema-user' });
assert.equal(
  (await db.select().from(schema.users).where(eq(schema.users.id, 'schema-user')).get())?.language,
  'en',
);
// A D1 batch must roll back earlier writes if a later statement fails.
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
sqlite.close();
console.log(
  'Drizzle query models match existing migrations; typed queries and batch rollback passed.',
);
