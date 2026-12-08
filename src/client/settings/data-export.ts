import { strToU8, zipSync } from 'fflate';
import { activitiesSchema, api, guideSchema, profileSchema } from '../api.js';
import { rubricMarkdown } from '../../shared/rubric.js';

const MAX_CHARACTERS = 25_000_000;
const changed = 'Calendar changed. Refresh and try again.';
const inline = (value: string) => value.replace(/\s+/g, ' ').replace(/([\\`*_[\]<>#])/g, '\\$1');

// Reuse the authenticated, user-scoped APIs and their revision-checked pagination.
// The archive is assembled on the user's device, never stored on our servers.
export async function markdownExport(read: (path: string) => Promise<unknown> = api) {
  const profile = profileSchema.parse(await read('/api/profile'));
  const guide = guideSchema.parse(await read('/api/rubric'));
  const files: Record<string, string> = {
    'README.md':
      '# Daymerit export\n\nExported: ' +
      new Date().toISOString() +
      '\n\n' +
      'This archive contains your activity log, scoring guide and basic account details.\n\n' +
      '- `days/`: one Markdown file per day with recorded activities.\n' +
      '- `scoring-guide.md`: your general instructions and scoring rules.\n' +
      '- `account.md`: your account details.\n\n' +
      'Records retain their original language and Markdown formatting. Empty days have no file.\n' +
      'Bot conversation history, security logs and credentials are not included.\n' +
      'For other personal-data requests or deletion, contact help@daymerit.io.\n',
    'account.md':
      '# Account\n\n' +
      '- Account ID: ' +
      inline(profile.id) +
      '\n' +
      '- Created: ' +
      inline(profile.created_at) +
      '\n' +
      '- Language: ' +
      inline(profile.language) +
      '\n' +
      '- Email: ' +
      inline(profile.email || 'Not linked') +
      '\n' +
      '- Email verified: ' +
      String(profile.emailVerified) +
      '\n' +
      '- Telegram ID: ' +
      inline(profile.telegram?.id || 'Not linked') +
      '\n',
    'scoring-guide.md': rubricMarkdown(guide) + '\n',
  };
  let cursor: number | null = 0;
  let snapshot: number | undefined;
  let characters = Object.values(files).reduce((sum, text) => sum + text.length, 0);
  let count = 0;
  while (cursor !== null) {
    const page = activitiesSchema.parse(
      await read(
        '/api/events?cursor=' + cursor + (snapshot === undefined ? '' : '&snapshot=' + snapshot),
      ),
    );
    if (page.snapshot === undefined || (snapshot !== undefined && page.snapshot !== snapshot))
      throw Error(changed);
    snapshot = page.snapshot;
    for (const event of page.events) {
      // Filenames use validated calendar dates, never user-authored titles or IDs.
      const path = 'days/' + event.date + '.md';
      const entry =
        '\n## ' +
        event.time +
        ' · ' +
        inline(event.title) +
        '\n\n' +
        '**Points:** ' +
        (event.points > 0 ? '+' : '') +
        event.points +
        '\n\n' +
        '**Entry ID:** ' +
        inline(event.id) +
        '\n' +
        (event.context ? '\n### Context\n\n' + event.context + '\n' : '') +
        (event.description ? '\n### Description\n\n' + event.description + '\n' : '');
      characters += entry.length;
      if (characters > MAX_CHARACTERS)
        throw Error('Export is too large for this browser. Contact help@daymerit.io.');
      files[path] = (files[path] || '# ' + event.date + '\n') + entry;
      count++;
    }
    const next = page.nextCursor ?? null;
    if (next !== null && (!Number.isSafeInteger(next) || next <= cursor || next > 1_000_000))
      throw Error('Invalid export pagination.');
    cursor = next;
  }
  // Detect changes during the final page or to the independently versioned guide.
  const finalEvents = activitiesSchema.parse(await read('/api/events'));
  const finalGuide = guideSchema.parse(await read('/api/rubric'));
  if (finalEvents.snapshot !== snapshot || finalGuide.version !== guide.version)
    throw Error(changed);
  files['README.md'] += '\nActivities: ' + count + '\n';
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
    { level: 0 },
  );
}

export async function downloadMarkdownExport() {
  const bytes = await markdownExport();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'daymerit-' + new Date().toISOString().slice(0, 10) + '.zip';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
