import { isValidTimeZone } from '../../shared/time-zone.js';
import { getLocale } from '../i18n/register.js';

export function formatUnixTimestamp(
  epochSeconds: number,
  timeZone: string | null | undefined,
): string {
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC';
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tz,
  }).format(new Date(epochSeconds * 1000));
}
