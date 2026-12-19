import { prompts } from '#prompts';
import { guideHasContent, rubricMarkdown } from '../../../shared/rubric.js';
import { DEFAULT_TARGET, type TargetSettings } from '../../../shared/targets.js';
import { formatDateTimeInZone, isValidTimeZone } from '../../../shared/time-zone.js';
import type { Guide } from '../../core/types.js';

export function systemPrompt(
  language: string,
  rubric: Guide & { version: number },
  memory: string | null,
  timeZone?: string | null,
  now: Date = new Date(),
  preferences: {
    language: string;
    calendarFormat?: import('../../../shared/calendar-format.js').CalendarFormat | undefined;
    target?: TargetSettings | undefined;
    telegram?: boolean;
    whatsapp?: boolean;
    discord?: boolean;
    continuingThread?: boolean;
    productHelp?: boolean;
  } = {
    language: 'en',
  },
): string {
  const zone = isValidTimeZone(timeZone) ? timeZone : null;
  return prompts.system({
    language,
    preferredLanguage: preferences.language,
    messenger: Boolean(preferences.telegram),
    showHelp: Boolean(preferences.telegram && preferences.productHelp),
    messengerName: preferences.discord ? 'Discord' : preferences.whatsapp ? 'WhatsApp' : 'Telegram',
    discord: Boolean(preferences.discord),
    whatsapp: Boolean(preferences.whatsapp),
    continuingThread: Boolean(preferences.continuingThread),
    hasGuide: guideHasContent(rubric),
    guide: rubricMarkdown(rubric),
    guideVersion: rubric.version,
    target: JSON.stringify(preferences.target ?? DEFAULT_TARGET),
    timeZone: zone,
    localNow: formatDateTimeInZone(now, zone ?? 'UTC'),
    calendarFormat: preferences.calendarFormat,
    weekStart: preferences.calendarFormat?.weekStart ?? 'monday',
    memory,
  });
}
