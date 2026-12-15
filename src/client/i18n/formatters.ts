import { displayLocale, type LanguageCode } from '../../shared/i18n/languages.js';
const PT_WEEKDAYS: readonly string[] = ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.'];
const REFERENCE_WEEK_START = new Date(Date.UTC(2026, 0, 5));
const REFERENCE_WEEK_END = new Date(Date.UTC(2026, 0, 11));
const REFERENCE_WEEK_DATES = Array.from(
  { length: 7 },
  (_, i) => new Date(Date.UTC(2026, 0, 5 + i)),
);

export type DateFormatOptions = Pick<
  Intl.DateTimeFormatOptions,
  'year' | 'month' | 'day' | 'weekday' | 'dateStyle' | 'timeStyle'
>;

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const integerFormatters = new Map<string, Intl.NumberFormat>();
const decimalFormatters = new Map<string, Intl.NumberFormat>();
const weekdayCache = new Map<string, readonly string[]>();

function getOrCreateDateFormatter(
  key: string,
  locale: string,
  options: DateFormatOptions,
): Intl.DateTimeFormat {
  const existing = dateFormatters.get(key);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  dateFormatters.set(key, formatter);
  return formatter;
}

export function shortDayFormatter(locale: string): Intl.DateTimeFormat {
  return getOrCreateDateFormatter(`dm|${locale}`, locale, { day: 'numeric', month: 'long' });
}

export function monthLongFormatter(locale: string): Intl.DateTimeFormat {
  return getOrCreateDateFormatter(`m|${locale}`, locale, { month: 'long' });
}

export function monthYearFormatter(locale: string): Intl.DateTimeFormat {
  return getOrCreateDateFormatter(`my|${locale}`, locale, { month: 'long', year: 'numeric' });
}

export function weekdayShortFormatter(locale: string): Intl.DateTimeFormat {
  return getOrCreateDateFormatter(`wd|${locale}`, locale, { weekday: 'short' });
}

export function cachedDateFormatter(
  locale: string,
  options: DateFormatOptions,
): Intl.DateTimeFormat {
  const key = `opt|${locale}|${options.year ?? ''}|${options.month ?? ''}|${options.day ?? ''}|${options.weekday ?? ''}|${options.dateStyle ?? ''}|${options.timeStyle ?? ''}`;
  return getOrCreateDateFormatter(key, locale, options);
}

export function cachedWeekdayNames(language: string, locale: string): readonly string[] {
  if (language === 'pt') {
    return PT_WEEKDAYS;
  }
  const key = `${language}|${locale}`;
  const existing = weekdayCache.get(key);
  if (existing) {
    return existing;
  }
  const formatter = weekdayShortFormatter(locale);
  const names = REFERENCE_WEEK_DATES.map((date) => formatter.format(date));
  weekdayCache.set(key, names);
  return names;
}

export function integerFormatter(locale: string): Intl.NumberFormat {
  const existing = integerFormatters.get(locale);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.NumberFormat(locale);
  integerFormatters.set(locale, formatter);
  return formatter;
}

export function decimalFormatter(locale: string): Intl.NumberFormat {
  const existing = decimalFormatters.get(locale);
  if (existing) {
    return existing;
  }
  const formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  decimalFormatters.set(locale, formatter);
  return formatter;
}

export function warmFormatters(language: LanguageCode, locale: string): void {
  const dm = shortDayFormatter(locale);
  dm.format(REFERENCE_WEEK_START);
  dm.formatRange(REFERENCE_WEEK_START, REFERENCE_WEEK_END);
  monthLongFormatter(locale).format(REFERENCE_WEEK_START);
  monthYearFormatter(locale).formatToParts(REFERENCE_WEEK_START);
  cachedWeekdayNames(language, locale);
  const numbers = displayLocale(language);
  integerFormatter(numbers).format(0);
  decimalFormatter(numbers).format(0);
}
