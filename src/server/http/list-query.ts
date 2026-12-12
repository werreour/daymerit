import { fail } from '../../shared/errors.js';

// Preserve every key for the endpoint's strict schema, including prototype names.
export function listQuery(url: URL) {
  const entries = new Map<string, string | number>();
  for (const [key, value] of url.searchParams) {
    if (key === 'offset') {
      fail('Invalid query parameter: offset is not supported.');
    }
    if (entries.has(key)) {
      fail(`Duplicate query parameter: ${key}.`);
    }
    if (key === 'limit' || key === 'snapshot') {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        fail(`Invalid ${key}.`);
      }
      entries.set(key, Number(value));
    } else {
      entries.set(key, value);
    }
  }
  return Object.fromEntries(entries);
}
