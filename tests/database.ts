import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Env } from '../src/server/core/types.js';
const names = await readdir('migrations');
const migrations = await Promise.all(
  names
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFile(`migrations/${name}`, 'utf8')),
);

// A transaction-preserving D1 test double. Row casts mirror D1's generic query API.
export function database(onQuery: () => void = () => {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const sql of migrations) {
    sqlite.exec(sql);
  }
  return bindTestDatabase(sqlite, onQuery);
}

export function bindTestDatabase(sqlite: DatabaseSync, onQuery: () => void = () => {}) {
  // Local D1 reports the delta including trigger and foreign-key changes.
  const totalChanges = () => Number(sqlite.prepare('SELECT total_changes() n').get()?.n);
  const batchExecutors = new WeakMap<D1PreparedStatement, <T>() => D1Result<T>>();
  function statement(sql: string, args: SQLInputValue[] = []): D1PreparedStatement {
    const result = <T>(before: number, rows: T[]): D1Result<T> => {
      const changes = totalChanges() - before;
      return {
        results: rows,
        success: true,
        meta: {
          duration: 0,
          size_after: 0,
          rows_read: rows.length,
          rows_written: changes,
          last_row_id: 0,
          changed_db: changes > 0,
          changes,
        },
      };
    };
    function raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
    function raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
    async function raw<T = unknown[]>(options?: {
      columnNames?: boolean;
    }): Promise<T[] | [string[], ...T[]]> {
      onQuery();
      const query = sqlite.prepare(sql);
      query.setReturnArrays(true);
      const rows = query.all(...args) as unknown as T[];
      return options?.columnNames ? [query.columns().map((c) => c.name), ...rows] : rows;
    }
    const prepared: D1PreparedStatement = {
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
            ) {
              return value as SQLInputValue;
            }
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
        return result(totalChanges(), sqlite.prepare(sql).all(...args) as T[]);
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        onQuery();
        const before = totalChanges();
        sqlite.prepare(sql).run(...args);
        return result<T>(before, []);
      },
      raw: raw,
    };
    batchExecutors.set(prepared, <T>() => {
      onQuery();
      return result(totalChanges(), sqlite.prepare(sql).all(...args) as T[]);
    });
    return prepared;
  }
  const DB: Env['DB'] = {
    prepare: statement,
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    withSession() {
      return { prepare: statement, batch: DB.batch.bind(DB), getBookmark: () => null };
    },
    dump() {
      return Promise.reject(
        new Error('Binary database export is not supported by this test double.'),
      );
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      sqlite.exec('BEGIN');
      try {
        const results: D1Result<T>[] = [];
        // Execute synchronously inside SQLite's transaction. Awaiting each
        // statement would let other requests interleave inside an atomic batch.
        for (const stmt of statements) {
          const execute = batchExecutors.get(stmt);
          if (!execute) {
            throw Error('Batch statement belongs to another database.');
          }
          results.push(execute<T>());
        }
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
