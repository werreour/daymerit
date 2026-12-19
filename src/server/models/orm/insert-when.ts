import { getTableColumns, is, SQL, sql } from 'drizzle-orm';
import type { SQLiteInsertValue, SQLiteTable } from 'drizzle-orm/sqlite-core';

// Drizzle's SQLite insert-select requires every destination column, in schema
// order. Conditional inserts here need database defaults for omitted columns.
// Keep the guard and write in one statement, including changes() in D1 batches.
export function insertWhen<T extends SQLiteTable>(
  table: T,
  row: SQLiteInsertValue<T>,
  condition: SQL,
  from?: SQLiteTable | SQL,
) {
  const columns = getTableColumns(table);
  const names: SQL[] = [];
  const values: SQL[] = [];
  for (const key in row) {
    if (!Object.hasOwn(row, key)) {
      continue;
    }
    const column = columns[key];
    const value = row[key];
    if (!column || value === undefined) {
      throw Error('Invalid conditional insert column.');
    }
    names.push(sql`${sql.identifier(column.name)}`);
    values.push(is(value, SQL) ? value : sql`${sql.param(value, column)}`);
  }
  const source = from ? sql` FROM ${from}` : sql.empty();
  return sql`INSERT INTO ${table} (${sql.join(names, sql`, `)})
    SELECT ${sql.join(values, sql`, `)}${source} WHERE ${condition}`;
}
