import {
  addDays,
  clippedCivilIso,
  civilIso,
  parseCivilDate,
  DAY_MS,
} from '../../shared/civil-date.js';
import { encodeEventCursor } from '../../shared/calendar-api.js';
import { fail } from '../../shared/errors.js';

export const BOT_PERIOD_SUMMARY_LIMIT = 124;
export const BOT_FIND_EVENTS_LIMIT = 20;
export const BOT_FIND_EVENTS_RANGE_MAX_LIMIT = 200;
const BOT_FIND_EVENTS_RANGE_MAX_DAYS = 36;
export const BOT_TEXT_SEARCH_CANDIDATE_LIMIT = 200;
const BOT_TEXT_SEARCH_DEFAULT_DAYS = 90;

export interface ActivitySearchQuery {
  from?: string | undefined;
  to?: string | undefined;
  query?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  snapshot?: number | undefined;
}

interface ActivitySearchItem {
  id: string;
  date: string;
  time: string;
  title: string;
  points: number;
  version: number;
  context: string;
  description: string;
}

export interface ActivitySearchResult {
  events: ActivitySearchItem[];
  totalPoints: number;
  limit: number;
  nextCursor: string | null;
  snapshot: number;
  partial: boolean;
  scanned: number;
  searchedRange: { from: string | null; to: string | null };
}

function inclusiveDaySpan(from: string, to: string): number | null {
  const start = parseCivilDate(from);
  const end = parseCivilDate(to);
  if (!start || !end || end < start) {
    return null;
  }
  return (+end - +start) / DAY_MS + 1;
}

export function resolveFindEventsLimit(
  from: string | undefined,
  to: string | undefined,
  requestedLimit: number | undefined,
): number {
  const spanDays = from && to ? inclusiveDaySpan(from, to) : null;
  const maxLimit =
    spanDays !== null && spanDays >= 1 && spanDays <= BOT_FIND_EVENTS_RANGE_MAX_DAYS
      ? BOT_FIND_EVENTS_RANGE_MAX_LIMIT
      : BOT_FIND_EVENTS_LIMIT;
  if (requestedLimit === undefined) {
    return BOT_FIND_EVENTS_LIMIT;
  }
  const normalized = Math.floor(requestedLimit);
  if (!Number.isFinite(normalized) || normalized < 1) {
    return 1;
  }
  return Math.min(normalized, maxLimit);
}

function shiftIsoDate(isoDate: string, days: number): string {
  const date = parseCivilDate(isoDate);
  if (!date) {
    fail('Invalid date.', 400);
  }
  return clippedCivilIso(addDays(date, days));
}

interface ScannedActivityRow {
  id: string;
  date: string;
  time: string;
  matched: number;
  title: string | null;
  points: number | null;
  version: number | null;
  context: string | null;
  description: string | null;
}

export function summarizeScannedMatches(
  scannedRows: readonly ScannedActivityRow[],
  snapshot: number,
  range: { from: string; to: string | undefined },
  limit: number,
): ActivitySearchResult {
  const matches: ActivitySearchItem[] = [];
  for (const row of scannedRows) {
    if (row.matched === 1) {
      matches.push({
        id: row.id,
        date: row.date,
        time: row.time,
        title: row.title ?? '',
        points: row.points ?? 0,
        version: row.version ?? 1,
        context: row.context ?? '',
        description: row.description ?? '',
      });
      if (matches.length > limit) {
        break;
      }
    }
  }
  const page = matches.slice(0, limit);
  const totalPoints = page.reduce((sum, item) => sum + item.points, 0);
  let nextCursor: string | null = null;
  if (matches.length > limit) {
    const lastMatch = page.at(-1);
    nextCursor = lastMatch ? encodeEventCursor(lastMatch) : null;
  } else if (scannedRows.length === BOT_TEXT_SEARCH_CANDIDATE_LIMIT) {
    const lastScanned = scannedRows.at(-1);
    nextCursor = lastScanned ? encodeEventCursor(lastScanned) : null;
  }
  return {
    events: page,
    totalPoints,
    limit,
    nextCursor,
    snapshot,
    partial: nextCursor !== null,
    scanned: scannedRows.length,
    searchedRange: { from: range.from, to: range.to ?? null },
  };
}

export function resolveTextSearchRange(
  from: string | undefined,
  to: string | undefined,
): { from: string; to: string | undefined } {
  if (from !== undefined) {
    return { from, to };
  }
  const effectiveTo = to ?? shiftIsoDate(civilIso(new Date()), 1);
  return {
    from: shiftIsoDate(effectiveTo, -BOT_TEXT_SEARCH_DEFAULT_DAYS),
    to: effectiveTo,
  };
}
