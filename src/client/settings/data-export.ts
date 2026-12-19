import { SUPPORT_EMAIL } from '../../browser/site.js';
import { DEFAULT_TARGET } from '../../shared/targets.js';
import { CALENDAR_PAGE_MAX_LIMIT, eventsPageSchema } from '../../shared/calendar-api.js';
import type { Guide } from '../../shared/schemas.js';
import { rubricMarkdown } from '../../shared/rubric.js';
import { strToU8, zipSync } from 'fflate';
import {
  ApiError,
  FULL_HISTORY_FROM,
  FULL_HISTORY_TO,
  eventsPagePath,
  guideSchema,
  profileSchema,
  requestJson,
  type Activity,
  type Profile,
} from '../api/index.js';

const MAX_CHARACTERS = 25_000_000;
const MAX_EXPORT_PAGES = 20_000;
const EXPORT_MAX_ATTEMPTS = 3;
const MIN_RETRY_DELAY_SECONDS = 1;
const MAX_RETRY_DELAY_SECONDS = 60;
const DEFAULT_RETRY_DELAY_SECONDS = 5;
const changed = 'Calendar changed. Refresh and try again.';
const inline = (value: string) => value.replace(/\s+/g, ' ').replace(/([\\`*_[\]<>#])/g, '\\$1');

type ExportReader = (path: string, accountId?: string, signal?: AbortSignal) => Promise<unknown>;
export type ExportWait = (delayMs: number, signal?: AbortSignal) => Promise<void>;

function waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const reason: unknown = signal?.reason;
      reject(reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function clampExportRetryDelayMs(error: ApiError): number {
  const rawSeconds = error.retryAfterSeconds ?? DEFAULT_RETRY_DELAY_SECONDS;
  const clamped = Math.min(MAX_RETRY_DELAY_SECONDS, Math.max(MIN_RETRY_DELAY_SECONDS, rawSeconds));
  return clamped * 1000;
}

async function readWithRateLimitRetry(
  read: ExportReader,
  path: string,
  accountId: string | undefined,
  signal: AbortSignal | undefined,
  wait: ExportWait,
): Promise<unknown> {
  for (let attempt = 1; attempt <= EXPORT_MAX_ATTEMPTS; attempt += 1) {
    signal?.throwIfAborted();
    try {
      return await read(path, accountId, signal);
    } catch (error) {
      if (signal?.aborted) {
        signal.throwIfAborted();
      }
      if (attempt >= EXPORT_MAX_ATTEMPTS || !(error instanceof ApiError) || error.status !== 429) {
        throw error;
      }
      await wait(clampExportRetryDelayMs(error), signal);
    }
  }
  throw Error(changed);
}

async function readExportApi(path: string, accountId?: string, signal?: AbortSignal) {
  return requestJson(path, {
    expectedAccount: accountId,
    fallbackError: changed,
    signal,
  });
}

function appendPageActivities(
  events: readonly Activity[],
  profileId: string,
  files: Record<string, string>,
  seenIds: Set<string>,
  state: { characters: number; count: number },
) {
  for (const event of events) {
    if (event.user_id !== profileId) {
      throw Error(changed);
    }
    if (seenIds.has(event.id)) {
      throw Error('Invalid export pagination.');
    }
    seenIds.add(event.id);
    // Filenames use validated calendar dates, never user-authored titles or IDs.
    const path = `days/${event.date}.md`;
    const entry = activityMarkdown(event);
    state.characters += entry.length;
    if (state.characters > MAX_CHARACTERS) {
      throw Error('Export is too large for this browser. Contact {email}.');
    }
    files[path] = (files[path] || `# ${event.date}\n`) + entry;
    state.count += 1;
  }
}

async function walkExportHistory(
  read: ExportReader,
  profileId: string,
  files: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ snapshot: number; count: number }> {
  let cursor: string | null = null;
  let snapshot: number | undefined;
  const seenCursors = new Set<string>();
  const seenIds = new Set<string>();
  const state = {
    characters: Object.values(files).reduce((sum, text) => sum + text.length, 0),
    count: 0,
  };
  for (let pageIndex = 0; pageIndex < MAX_EXPORT_PAGES; pageIndex += 1) {
    signal?.throwIfAborted();
    const pagePath = eventsPagePath({
      from: FULL_HISTORY_FROM,
      to: FULL_HISTORY_TO,
      cursor: cursor ?? undefined,
      snapshot,
      limit: CALENDAR_PAGE_MAX_LIMIT,
    });
    const page = eventsPageSchema.parse(await read(pagePath, profileId, signal));
    if (snapshot !== undefined && page.snapshot !== snapshot) {
      throw Error(changed);
    }
    snapshot = page.snapshot;
    appendPageActivities(page.events, profileId, files, seenIds, state);
    const next = page.nextCursor;
    if (next === null) {
      return { snapshot, count: state.count };
    }
    if (page.events.length === 0 || next === cursor || seenCursors.has(next)) {
      throw Error('Invalid export pagination.');
    }
    if (cursor !== null) {
      seenCursors.add(cursor);
    }
    cursor = next;
  }
  throw Error('Invalid export pagination.');
}

// Reuse the authenticated, user-scoped APIs and their revision-checked pagination.
// The archive is assembled on the user's device, never stored on our servers.
export async function markdownExport(
  read: ExportReader = readExportApi,
  signal?: AbortSignal,
  expectedAccount?: string,
  wait: ExportWait = waitWithAbort,
) {
  signal?.throwIfAborted();
  const retryRead: ExportReader = (path, accountId, readSignal) =>
    readWithRateLimitRetry(read, path, accountId, readSignal, wait);
  const profile = profileSchema.parse(await retryRead('/api/profile', expectedAccount, signal));
  if (expectedAccount !== undefined && profile.id !== expectedAccount) {
    throw Error(changed);
  }
  const guide = guideSchema.parse(await retryRead('/api/rubric', profile.id, signal));
  const files = exportFiles(profile, guide);
  const { snapshot, count } = await walkExportHistory(retryRead, profile.id, files, signal);
  // Detect changes during the final page or to the independently versioned guide.
  const finalEvents = eventsPageSchema.parse(
    await retryRead(
      eventsPagePath({ from: FULL_HISTORY_FROM, to: FULL_HISTORY_TO, limit: 1 }),
      profile.id,
      signal,
    ),
  );
  const finalGuide = guideSchema.parse(await retryRead('/api/rubric', profile.id, signal));
  const finalProfile = profileSchema.parse(await retryRead('/api/profile', profile.id, signal));
  if (
    finalProfile.id !== profile.id ||
    finalProfile.time_zone !== profile.time_zone ||
    JSON.stringify(finalProfile.calendar_format) !== JSON.stringify(profile.calendar_format) ||
    JSON.stringify(finalProfile.target ?? DEFAULT_TARGET) !==
      JSON.stringify(profile.target ?? DEFAULT_TARGET) ||
    finalEvents.snapshot !== snapshot ||
    finalGuide.version !== guide.version
  ) {
    throw Error(changed);
  }
  signal?.throwIfAborted();
  files['README.md'] += `\nActivities: ${count}\n`;
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
    { level: 0 },
  );
}

export async function downloadMarkdownExport(expectedAccount: string, signal?: AbortSignal) {
  const bytes = await markdownExport(readExportApi, signal, expectedAccount);
  signal?.throwIfAborted();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `daymerit-${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function activityMarkdown(event: Activity): string {
  return `
## ${event.time} · ${inline(event.title)}

**Points:** ${event.points > 0 ? '+' : ''}${event.points}

**Entry ID:** ${inline(event.id)}
${event.context ? `\n### Context\n\n${event.context}\n` : ''}${event.description ? `\n### Description\n\n${event.description}\n` : ''}`;
}

function exportFiles(profile: Profile, guide: Guide): Record<string, string> {
  return {
    'README.md': `# Daymerit export

Exported: ${new Date().toISOString()}

This archive contains your activity log, scoring guide and basic account details.

- \`days/\`: one Markdown file per day with recorded activities.
- \`scoring-guide.md\`: your general instructions and scoring rules.
- \`account.md\`: your account details.

Records retain their original language and Markdown formatting. Empty days have no file.
Bot conversation history, security logs and credentials are not included.
For other personal-data requests or deletion, contact ${SUPPORT_EMAIL}.
`,
    'account.md': `# Account

- Account ID: ${inline(profile.id)}
- Created: ${inline(profile.created_at)}
- Language: ${inline(profile.language)}
- Theme: ${inline(profile.theme ?? 'Not set')}
- Point target: ${profile.target?.points ?? DEFAULT_TARGET.points} per ${profile.target?.period ?? DEFAULT_TARGET.period}
- Uses default target: ${String(profile.target?.usesDefaultTarget ?? true)}
- Time zone: ${inline(profile.time_zone || 'Not set')}
- Calendar format: ${profile.calendar_format ? `${profile.calendar_format.date}, ${profile.calendar_format.time}, ${profile.calendar_format.weekStart}` : 'Not set'}
- Email: ${inline(profile.email || 'Not linked')}
- Email verified: ${String(profile.emailVerified)}
- Telegram ID: ${inline(profile.telegram?.id || 'Not linked')}
- Discord linked: ${String(Boolean(profile.discord?.linked))}
- WhatsApp linked: ${String(profile.whatsapp.linked)}
- Voice message language: ${inline(profile.voice_language || 'Automatic')}
`,
    'scoring-guide.md': `${rubricMarkdown(guide)}\n`,
  };
}
