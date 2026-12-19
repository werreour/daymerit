import { readFile } from 'node:fs/promises';

const headers = await readFile('public/_headers', 'utf8');

// Match the single global Workers Assets header block in local browser tests.
export function readAssetHeaders(): Record<string, string> {
  const lines = headers.trim().split(/\r?\n/);
  if (lines.shift() !== '/*') {
    throw Error('Preview expects a global static asset header block.');
  }
  return Object.fromEntries(
    lines.map((line) => {
      const match = /^\s+([^:]+):\s*(.*)$/.exec(line);
      if (!match) {
        throw Error('Unsupported static asset header rule.');
      }
      return [match[1]!, match[2]!];
    }),
  );
}
