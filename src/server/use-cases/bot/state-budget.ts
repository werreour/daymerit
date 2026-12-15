import { encodeEventCursor } from '../../../shared/calendar-api.js';
import { HttpError } from '../../../shared/errors.js';
import { jsonUtf8Bytes, truncateUtf8, utf8Bytes } from '../../../shared/text.js';
import type { ModelItem } from './ai-types.js';

export { jsonUtf8Bytes, truncateUtf8, utf8Bytes };

export class BotExecutionLimitError extends HttpError {
  constructor(message: string, status = 422) {
    super(message, status);
    this.name = 'BotExecutionLimitError';
  }
}

export const WRITE_RECEIPT_BYTES = 4096;
export const MAX_MODEL_OUTPUT_BYTES = 60_000;
export const MAX_RUBRIC_TOOL_OUTPUT_BYTES = 64_000;
export const MAX_FIND_EVENTS_OUTPUT_BYTES = 48_000;
export const COMPACT_STATE_TARGET_BYTES = 64_000;
export const MAX_TURN_STATE_BYTES = 150_000;
export const MAX_SUMMARIZE_INPUT_BYTES = 24_000;

const READ_ONLY_TOOLS = new Set(['read_rubric', 'find_events', 'period_stats']);
export function isReadOnlyTool(name: string | undefined) {
  return name !== undefined && READ_ONLY_TOOLS.has(name);
}
const COMPACT_EVENTS_DETAIL_LIMIT = 25;
const FIND_EVENTS_META_KEYS = [
  'totalPoints',
  'limit',
  'nextCursor',
  'snapshot',
  'partial',
  'scanned',
  'searchedRange',
] as const;

function fitJsonText(value: string, maxJsonBytes: number): string {
  if (jsonUtf8Bytes(value) <= maxJsonBytes) {
    return value;
  }
  let limit = Math.max(0, maxJsonBytes - 2);
  let candidate = truncateUtf8(value, limit);
  while (limit > 0 && jsonUtf8Bytes(candidate) > maxJsonBytes) {
    limit = Math.floor(limit * 0.75);
    candidate = truncateUtf8(value, limit);
  }
  return jsonUtf8Bytes(candidate) <= maxJsonBytes ? candidate : '';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function parseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    return asRecord(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function str(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

function findEventsMeta(record: Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  for (const key of FIND_EVENTS_META_KEYS) {
    if (key in record) {
      meta[key] = record[key];
    }
  }
  return meta;
}

function compactEvent(
  rawEvent: unknown,
  titleBytes: number,
  bodyBytes = 0,
): Record<string, unknown> | null {
  const event = asRecord(rawEvent);
  if (!event) {
    return null;
  }
  return {
    id: event.id,
    date: event.date,
    time: event.time,
    title: truncateUtf8(str(event, 'title'), titleBytes),
    points: event.points,
    version: event.version,
    ...(bodyBytes > 0
      ? {
          context: truncateUtf8(str(event, 'context'), bodyBytes),
          description: truncateUtf8(str(event, 'description'), bodyBytes),
        }
      : {}),
  };
}

export function serializeToolOutput(
  toolName: string | undefined,
  result: unknown,
  maxBytes = MAX_FIND_EVENTS_OUTPUT_BYTES,
): string {
  const raw = JSON.stringify(result);
  // The receipt is itself a JSON string inside the turn. Account for escaping
  // at both layers and omit optional prose before it can exhaust the reservation.
  const batch = toolName === 'batch_events' && asRecord(result)?.results;
  const reserved = WRITE_RECEIPT_BYTES * (Array.isArray(batch) ? Math.max(1, batch.length) : 1);
  if (!isReadOnlyTool(toolName) && jsonUtf8Bytes(raw) > reserved) {
    return JSON.stringify(result, (key, value: unknown) =>
      key === 'rule' || key === 'title' ? undefined : value,
    );
  }
  if (toolName !== 'find_events' || utf8Bytes(raw) <= maxBytes) {
    return raw;
  }
  const record = asRecord(result);
  if (!record || !Array.isArray(record.events)) {
    return raw;
  }
  const meta = findEventsMeta(record);
  const withPreviews = JSON.stringify({
    ...meta,
    events: record.events.map((event) => compactEvent(event, 200, 300) ?? {}),
    truncated: true,
  });
  if (utf8Bytes(withPreviews) <= maxBytes) {
    return withPreviews;
  }
  const withShortPreviews = JSON.stringify({
    ...meta,
    events: record.events.map((event) => compactEvent(event, 120, 100) ?? {}),
    truncated: true,
  });
  if (utf8Bytes(withShortPreviews) <= maxBytes) {
    return withShortPreviews;
  }
  const headers = record.events.map((event) => compactEvent(event, 120) ?? {});
  const headersJson = JSON.stringify({ ...meta, events: headers, truncated: true });
  if (utf8Bytes(headersJson) <= maxBytes) {
    return headersJson;
  }
  const shortHeaders = record.events.map((event) => compactEvent(event, 60) ?? {});
  const shortHeadersJson = JSON.stringify({ ...meta, events: shortHeaders, truncated: true });
  if (utf8Bytes(shortHeadersJson) <= maxBytes) {
    return shortHeadersJson;
  }
  return boundFindEventsFallback(meta, shortHeaders, maxBytes);
}

function cursorForEvent(event: Record<string, unknown> | undefined): string | null {
  if (
    event &&
    typeof event.date === 'string' &&
    typeof event.time === 'string' &&
    typeof event.id === 'string'
  ) {
    return encodeEventCursor({ date: event.date, time: event.time, id: event.id });
  }
  return null;
}

function sumEventPoints(events: readonly unknown[]): number {
  let total = 0;
  for (const entry of events) {
    const record = asRecord(entry);
    if (record && typeof record.points === 'number' && Number.isFinite(record.points)) {
      total += record.points;
    }
  }
  return total;
}

function rollupEventsByDay(
  events: readonly unknown[],
): { date: string; count: number; points: number }[] {
  const byDate = new Map<string, { date: string; count: number; points: number }>();
  for (const entry of events) {
    const record = asRecord(entry);
    if (!record || typeof record.date !== 'string') {
      continue;
    }
    const points =
      typeof record.points === 'number' && Number.isFinite(record.points) ? record.points : 0;
    const existing = byDate.get(record.date);
    if (existing) {
      existing.count += 1;
      existing.points += points;
    } else {
      byDate.set(record.date, { date: record.date, count: 1, points });
    }
  }
  return [...byDate.values()];
}

function boundFindEventsFallback(
  meta: Record<string, unknown>,
  headers: Record<string, unknown>[],
  maxBytes: number,
): string {
  const kept: Record<string, unknown>[] = [];
  const hasTotalPoints = 'totalPoints' in meta;
  let keptPoints = 0;
  for (const event of headers) {
    const entry: Record<string, unknown> = {
      ...event,
      title: truncateUtf8(str(event, 'title'), 60),
    };
    const entryPoints =
      typeof event.points === 'number' && Number.isFinite(event.points) ? event.points : 0;
    const nextKeptCount = kept.length + 1;
    const omitted = headers.length - nextKeptCount;
    const nextCursor =
      omitted > 0 ? (cursorForEvent(entry) ?? meta.nextCursor ?? null) : (meta.nextCursor ?? null);
    const candidate = JSON.stringify({
      ...meta,
      ...(hasTotalPoints ? { totalPoints: keptPoints + entryPoints } : {}),
      nextCursor,
      partial: true,
      events: [...kept, entry],
      omittedEvents: omitted,
      truncated: true,
    });
    if (utf8Bytes(candidate) > maxBytes) {
      break;
    }
    kept.push(entry);
    keptPoints += entryPoints;
  }
  const omitted = headers.length - kept.length;
  const lastKept = kept.at(-1);
  const nextCursor =
    kept.length > 0
      ? omitted > 0
        ? (cursorForEvent(lastKept) ?? meta.nextCursor ?? null)
        : (meta.nextCursor ?? null)
      : null;
  const bounded = JSON.stringify({
    ...meta,
    ...(hasTotalPoints ? { totalPoints: keptPoints } : {}),
    nextCursor,
    partial: true,
    events: kept,
    omittedEvents: omitted,
    truncated: true,
  });
  if (utf8Bytes(bounded) <= maxBytes) {
    return bounded;
  }
  const minimal = JSON.stringify({
    events: [],
    omittedEvents: headers.length,
    partial: true,
    truncated: true,
  });
  if (utf8Bytes(minimal) <= maxBytes) {
    return minimal;
  }
  throw new BotExecutionLimitError('Tool output exceeded size limit.', 413);
}

function compactOlderReadOutput(name: string, raw: string | undefined): string {
  const parsed = parseJsonObject(raw);
  if (!parsed || parsed.error || parsed.compacted === true) {
    return raw ?? '';
  }
  if (name === 'period_stats') {
    const activities = Array.isArray(parsed.activities)
      ? parsed.activities.map((value) => {
          const row = asRecord(value);
          return { time: row?.time, points: row?.points };
        })
      : undefined;
    return JSON.stringify({
      ...parsed,
      activities,
      sampleActivities: undefined,
      reflectionEvidence: undefined,
      compacted: true,
    });
  }
  if (name === 'read_rubric') {
    const ruleCount = Array.isArray(parsed.rules) ? parsed.rules.length : 0;
    return JSON.stringify({ version: parsed.version, ruleCount, compacted: true });
  }
  const events = Array.isArray(parsed.events) ? parsed.events : [];
  const meta = findEventsMeta(parsed);
  const totalPoints =
    typeof parsed.totalPoints === 'number' ? parsed.totalPoints : sumEventPoints(events);
  if (events.length > COMPACT_EVENTS_DETAIL_LIMIT) {
    return JSON.stringify({
      ...meta,
      count: events.length,
      eventCount: events.length,
      totalPoints,
      days: rollupEventsByDay(events),
      omittedEventDetails: true,
      compacted: true,
    });
  }
  return JSON.stringify({
    ...meta,
    eventCount: events.length,
    totalPoints,
    events: events.map((entry) => compactEvent(entry, 80) ?? {}),
    compacted: true,
  });
}

function isPlainHistoryMessage(item: ModelItem | undefined, role: 'user' | 'assistant'): boolean {
  return Boolean(item && item.type === undefined && item.role === role);
}

export function compactTurnState(
  state: ModelItem[],
  {
    targetBytes = COMPACT_STATE_TARGET_BYTES,
    maxBytes = MAX_TURN_STATE_BYTES,
  }: { targetBytes?: number; maxBytes?: number } = {},
): ModelItem[] {
  const effectiveTarget = Math.min(targetBytes, maxBytes);
  if (jsonUtf8Bytes(state) <= effectiveTarget) {
    return [...state];
  }
  const items = state.map((item) => ({ ...item }));
  const callNames = new Map<string, string>();
  let lastOutputIndex = -1;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item?.type === 'function_call' && item.call_id && item.name) {
      callNames.set(item.call_id, item.name);
    } else if (item?.type === 'function_call_output') {
      lastOutputIndex = index;
    }
  }
  let olderStop = items.length;
  if (lastOutputIndex === items.length - 1) {
    olderStop = lastOutputIndex;
    while (olderStop > 0 && items[olderStop - 1]?.type === 'function_call_output') {
      olderStop--;
    }
  }
  for (let index = 0; index < olderStop; index++) {
    const item = items[index];
    const name =
      item?.type === 'function_call_output' && item.call_id
        ? callNames.get(item.call_id)
        : undefined;
    if (item && name && isReadOnlyTool(name)) {
      item.output = compactOlderReadOutput(name, item.output);
    }
  }
  while (
    jsonUtf8Bytes(items) > maxBytes &&
    items.length >= 3 &&
    isPlainHistoryMessage(items[0], 'user') &&
    isPlainHistoryMessage(items[1], 'assistant') &&
    isPlainHistoryMessage(items[2], 'user')
  ) {
    items.splice(0, 2);
  }
  if (jsonUtf8Bytes(items) > maxBytes) {
    throw new BotExecutionLimitError('Turn context exceeded size limit.', 413);
  }
  return items;
}

function summarizeToolResult(name: string, raw: string | undefined): Record<string, unknown> {
  const parsed = parseJsonObject(raw);
  if (!parsed) {
    return { type: 'tool', name, output: truncateUtf8(raw ?? '', 300) };
  }
  if (parsed.error) {
    const message = typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error);
    return {
      type: 'tool',
      name,
      ok: false,
      ...(typeof parsed.status === 'number' ? { status: parsed.status } : {}),
      error: truncateUtf8(message, 300),
    };
  }
  if (name === 'batch_events' && Array.isArray(parsed.results)) {
    return {
      type: 'tool',
      name,
      results: parsed.results.map((entry) => {
        const action = asRecord(entry);
        if (!action || !['add_event', 'edit_event', 'delete_event'].includes(str(action, 'name'))) {
          return { ok: false };
        }
        return summarizeToolResult(str(action, 'name'), JSON.stringify(action.result));
      }),
    };
  }
  if (name === 'add_event' || name === 'edit_event') {
    return {
      type: 'tool',
      name,
      ok: true,
      event: compactEvent(parsed.event, 200),
      ...(typeof parsed.previousDate === 'string' ? { previousDate: parsed.previousDate } : {}),
    };
  }
  if (name === 'delete_event') {
    return { type: 'tool', name, ok: true, deleted: compactEvent(parsed.deleted, 200) };
  }
  if (name === 'update_rubric' || name === 'read_rubric') {
    const hasRules = Array.isArray(parsed.rules);
    const rules = hasRules ? (parsed.rules as unknown[]) : [];
    const ruleIds = rules
      .slice(0, 50)
      .map((entry) => asRecord(entry)?.id)
      .filter((id): id is string => typeof id === 'string');
    return {
      type: 'tool',
      name,
      ok: true,
      version: parsed.version,
      ruleCount: typeof parsed.ruleCount === 'number' ? parsed.ruleCount : rules.length,
      ...(hasRules ? { ruleIds } : {}),
    };
  }
  if (name === 'period_stats') {
    return {
      type: 'tool',
      name,
      ok: true,
      from: parsed.from,
      to: parsed.to,
      totalPoints: parsed.totalPoints,
      eventCount: parsed.eventCount,
      target: parsed.target,
    };
  }
  if (name === 'find_events') {
    const events = Array.isArray(parsed.events) ? parsed.events : [];
    return {
      type: 'tool',
      name,
      ok: true,
      eventCount: typeof parsed.eventCount === 'number' ? parsed.eventCount : events.length,
      ...(typeof parsed.totalPoints === 'number' ? { totalPoints: parsed.totalPoints } : {}),
      events: events.slice(0, 20).map((entry) => compactEvent(entry, 80)),
    };
  }
  if (name === 'set_timezone') {
    return {
      type: 'tool',
      name,
      ok: true,
      timeZone: parsed.timeZone,
      currentLocalDateTime: parsed.currentLocalDateTime,
    };
  }
  return { type: 'tool', name, ok: true, output: truncateUtf8(raw ?? '', 300) };
}

function currentTurnSummaryEntries(current: ModelItem[]): Record<string, unknown>[] {
  const callNames = new Map<string, string>();
  let start = 0;
  for (let index = 0; index < current.length; index++) {
    const item = current[index];
    if (item?.type === 'function_call' && item.call_id && item.name) {
      callNames.set(item.call_id, item.name);
    } else if (isPlainHistoryMessage(item, 'user')) {
      start = index;
    }
  }
  const entries: Record<string, unknown>[] = [];
  for (let index = start; index < current.length; index++) {
    const item = current[index];
    if (item?.role === 'user' && typeof item.content === 'string') {
      entries.push({ role: 'user', text: truncateUtf8(item.content, 1500) });
    } else if (item?.type === 'function_call_output') {
      const name = item.call_id ? (callNames.get(item.call_id) ?? 'unknown') : 'unknown';
      entries.push(summarizeToolResult(name, item.output));
    }
  }
  return entries;
}

export function buildSummarizeInput(
  previous: string | null,
  current: ModelItem[],
  reply: string,
  maxBytes = MAX_SUMMARIZE_INPUT_BYTES,
): string {
  let prev = previous === null ? null : truncateUtf8(previous, 6000);
  let rep = truncateUtf8(reply, 4000);
  const entries = currentTurnSummaryEntries(current);
  let serialized = JSON.stringify({ previous: prev, current: entries, reply: rep });
  while (entries.length > 0 && utf8Bytes(serialized) > maxBytes) {
    entries.shift();
    serialized = JSON.stringify({ previous: prev, current: entries, reply: rep });
  }
  if (utf8Bytes(serialized) <= maxBytes) {
    return serialized;
  }
  const shell = utf8Bytes('{"previous":,"current":[],"reply":}');
  const available = Math.max(4, maxBytes - shell);
  if (prev !== null) {
    prev = fitJsonText(prev, Math.max(2, Math.min(available - 2, Math.floor(available * 0.6))));
  }
  const usedByPrev = prev === null ? 4 : jsonUtf8Bytes(prev);
  rep = fitJsonText(rep, Math.max(2, maxBytes - shell - usedByPrev));
  return JSON.stringify({ previous: prev, current: entries, reply: rep });
}
