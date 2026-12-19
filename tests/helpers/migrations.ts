import { readFileSync, readdirSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
export function migrate(db: DatabaseSync, from: string, to: string) {
  for (const path of readdirSync('migrations')
    .filter((x) => x.endsWith('.sql') && x >= from && x < to)
    .sort()) {
    db.exec(readFileSync(`migrations/${path}`, 'utf8'));
  }
}
