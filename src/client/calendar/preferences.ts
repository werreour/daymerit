import { signal } from '@preact/signals';
import { europeanFormat, type CalendarFormat } from '../../shared/calendar-format.js';
import { isValidTimeZone } from '../../shared/time-zone.js';

export const calendarFormat = signal<CalendarFormat | null>(null);

export function browserTimeZone() {
  const value = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(value) ? value : '';
}

function firstDay(
  locale: Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  },
): CalendarFormat['weekStart'] {
  const info = locale.getWeekInfo?.() ?? locale.weekInfo;
  if (info) {
    return info.firstDay === 7 ? 'sunday' : 'monday';
  }
  return locale.region === 'US' ? 'sunday' : 'monday';
}

export function browserCalendarFormat(language = globalThis.navigator?.language): CalendarFormat {
  if (!language) {
    return europeanFormat;
  }
  try {
    const requested = new Intl.Locale(language);
    // A language-only English preference is ambiguous. Keep the European fallback.
    const locale =
      !requested.region && ['ja', 'zh'].includes(requested.language)
        ? requested.maximize()
        : requested;
    if (!locale.region) {
      return europeanFormat;
    }
    const format = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
    });
    const first = format
      .formatToParts(0)
      .find((part) => ['day', 'month', 'year'].includes(part.type))?.type;
    return {
      date: first === 'month' ? 'mdy' : first === 'year' ? 'ymd' : 'dmy',
      time: format.resolvedOptions().hour12 ? '12h' : '24h',
      weekStart: firstDay(locale),
    };
  } catch {
    return europeanFormat;
  }
}

// Only the explicit browser preset in Settings should import a regional week start.
export function initialCalendarFormat(language = globalThis.navigator?.language): CalendarFormat {
  return { ...browserCalendarFormat(language), weekStart: 'monday' };
}
