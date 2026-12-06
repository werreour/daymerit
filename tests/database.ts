import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Env } from '../server/types.js';
// A transaction-preserving D1 test double. Row casts mirror D1's generic query API.
export function database(onQuery: () => void = () => {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const name of readdirSync('migrations')
    .filter((x) => x.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync('migrations/' + name, 'utf8'));
  function statement(sql: string, args: SQLInputValue[] = []): D1PreparedStatement {
    const result = <T>(rows: T[]): D1Result<T> => ({
      results: rows,
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: rows.length,
        rows_written: Number(sqlite.prepare('SELECT changes() n').get()?.n || 0),
        last_row_id: 0,
        changed_db: true,
        changes: Number(sqlite.prepare('SELECT changes() n').get()?.n || 0),
      },
    });
    function raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    function raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    async function raw<T = unknown[]>(options?: {
      columnNames?: boolean;
    }): Promise<T[] | [string[], ...T[]]> {
      onQuery();
      const query = sqlite.prepare(sql);
      const rows = query.all(...args).map((row) => Object.values(row)) as T[];
      return options?.columnNames ? [query.columns().map((c) => c.name), ...rows] : rows;
    }
    return {
      bind(...values: unknown[]) {
        return statement(
          sql,
          values.map((value) => {
            if (
              value === null ||
              typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'bigint' ||
              ArrayBuffer.isView(value)
            )
              return value as SQLInputValue;
            throw Error('Unsupported database binding');
          }),
        );
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        onQuery();
        const row = sqlite.prepare(sql).get(...args);
        return (row ? (column ? row[column] : row) : null) as T | null;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        onQuery();
        return result(sqlite.prepare(sql).all(...args) as T[]);
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        onQuery();
        sqlite.prepare(sql).run(...args);
        return result<T>([]);
      },
      raw: raw,
    };
  }
  const DB: Env['DB'] = {
    prepare: statement,
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      sqlite.exec('BEGIN');
      try {
        const results: D1Result<T>[] = [];
        for (const stmt of statements) results.push(await stmt.all<T>());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { DB, sqlite };
}
