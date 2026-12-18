import { PreferencePicker } from './PreferencePicker.js';
import { useMemo, useRef, useState } from 'preact/hooks';
import {
  clockTime,
  calendarFormatSchema,
  type CalendarFormat,
} from '../../shared/calendar-format.js';
import { formatDateTimeInZone, isValidTimeZone } from '../../shared/time-zone.js';
import type { Profile } from '../api/account.js';
import { calendarDayFormatter, todayInTimeZone } from '../calendar/model.js';
import {
  browserCalendarFormat,
  browserTimeZone,
  initialCalendarFormat,
} from '../calendar/preferences.js';
import { getLocale, t } from '../i18n/register.js';
import { sessionStore } from '../stores/index.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './CalendarSettings.styles.js';

interface Props {
  open: boolean;
  profile: Profile;
  close: () => void;
  onError: (error: unknown) => void;
  saving: boolean;
  setSaving: (saving: boolean) => void;
}

const example = new Date('2026-12-31T00:00:00Z');
const times = { '24h': '18:30', '12h': '6:30 PM' };
// ICU versions disagree on which IANA name to return. Keep both names searchable.
const renamedZones = [
  ['Europe/Kiev', 'Europe/Kyiv'],
  ['America/Godthab', 'America/Nuuk'],
  ['Atlantic/Faeroe', 'Atlantic/Faroe'],
  ['Pacific/Ponape', 'Pacific/Pohnpei'],
  ['Pacific/Truk', 'Pacific/Chuuk'],
  ['Africa/Asmera', 'Africa/Asmara'],
  ['Asia/Katmandu', 'Asia/Kathmandu'],
  ['Asia/Calcutta', 'Asia/Kolkata'],
  ['Asia/Saigon', 'Asia/Ho_Chi_Minh'],
  ['Asia/Rangoon', 'Asia/Yangon'],
] as const;
function zoneName(zone: string) {
  const current = renamedZones.find(([legacy]) => legacy === zone)?.[1] ?? zone;
  return current.replaceAll('_', ' ') || '—';
}
function zoneOption(zone: string) {
  const alias = renamedZones.find(([, current]) => current === zone)?.[0];
  return [zone, zoneName(zone), alias ?? zone] as const;
}
function ZoneSelect({ value, change }: { value: string; change: (zone: string) => void }) {
  const zones = useMemo(
    () =>
      typeof Intl.supportedValuesOf === 'function'
        ? Array.from(
            new Map(
              ['UTC', ...Intl.supportedValuesOf('timeZone'), browserTimeZone(), value]
                .filter(Boolean)
                .map((zone) => [zoneName(zone), zone] as const),
            ).values(),
          )
            .map(zoneOption)
            .sort((a, b) => a[1].localeCompare(b[1], 'en'))
        : [],
    [value],
  );
  if (zones.length) {
    return (
      <PreferencePicker
        id="calendar-zone"
        label={t('Time zone')}
        row
        displayValue={zoneName(value).split('/').at(-1) ?? value}
        searchable
        value={value}
        options={zones}
        onSelect={change}
      />
    );
  }
  return (
    <label>
      {t('Time zone')}
      <input
        id="calendar-zone"
        required
        value={value}
        onInput={(e) => change(e.currentTarget.value)}
      />
    </label>
  );
}

function formatOptions() {
  return {
    date: {
      dmy: calendarDayFormatter('dmy').format(example),
      mdy: calendarDayFormatter('mdy').format(example),
      ymd: calendarDayFormatter('ymd').format(example),
    },
    time: times,
    weekStart: { monday: t('Monday'), sunday: t('Sunday') },
  };
}

const formatFields = ['date', 'time', 'weekStart'] as const;

function FormatFields({
  format,
  change,
}: {
  format: CalendarFormat;
  change: (format: CalendarFormat) => void;
}) {
  const options = formatOptions();
  const labels = { date: t('Date format'), time: t('Time format'), weekStart: t('Week starts on') };
  return (
    <>
      {formatFields.map((field) => (
        <PreferencePicker
          key={field}
          row
          id={`calendar-${field}`}
          label={labels[field]}
          value={format[field]}
          options={Object.entries(options[field])}
          onSelect={(value) => change(calendarFormatSchema.parse({ ...format, [field]: value }))}
        />
      ))}
    </>
  );
}

function browserPreview(zone: string, format: CalendarFormat) {
  const local = browserCalendarFormat();
  const localZone = browserTimeZone() || zone;
  const options = formatOptions();
  const different =
    zoneName(localZone) !== zoneName(zone) ||
    formatFields.some((field) => local[field] !== format[field]);
  const description = [
    zoneName(localZone).split('/').at(-1),
    options.date[local.date],
    times[local.time],
    t(local.weekStart === 'monday' ? 'Week starts on Monday' : 'Week starts on Sunday'),
  ].join(' · ');
  return { zone: localZone, format: local, description, different };
}

function useCalendarDraft({ profile, open, close, onError, saving, setSaving }: Props) {
  const saved = profile.calendar_format ?? initialCalendarFormat();
  const [draft, setDraft] = useState<{ zone: string; format: CalendarFormat } | null>(null);
  const { zone, format } = draft ?? { zone: profile.time_zone ?? browserTimeZone(), format: saved };
  const lifetime = useAbortLifetime(open);
  const formatChanged =
    !profile.calendar_format || formatFields.some((key) => saved[key] !== format[key]);
  const zoneChanged = zone !== profile.time_zone;
  const dirty = zoneChanged || formatChanged;
  const save = async () => {
    const signal = lifetime.getSignal();
    if (!dirty || saving || signal.aborted || !isValidTimeZone(zone)) {
      return;
    }
    setSaving(true);
    try {
      await sessionStore.saveProfile({
        expectedAccount: profile.id,
        ...(formatChanged ? { calendarFormat: format } : {}),
        ...(zoneChanged ? { timeZone: zone } : {}),
      });
      // A committed save belongs to the account even if the user already went Back.
      // An unset format loads Monday-based totals, even on a Sunday-first browser.
      if (zoneChanged || (profile.calendar_format?.weekStart ?? 'monday') !== format.weekStart) {
        void sessionStore.refresh();
      }
      if (!signal.aborted) {
        close();
      }
    } catch (error) {
      onError(error);
    } finally {
      setSaving(false);
    }
  };
  return { zone, format, dirty, saving, save, setDraft };
}

function CalendarPreview({ zone, format }: { zone: string; format: CalendarFormat }) {
  if (!isValidTimeZone(zone)) {
    return null;
  }
  const now = new Date();
  const offset = new Intl.DateTimeFormat(getLocale(), {
    timeZone: zone,
    timeZoneName: 'shortOffset',
  })
    .formatToParts(now)
    .find((part) => part.type === 'timeZoneName')?.value;
  const day = calendarDayFormatter(format.date).format(todayInTimeZone(zone, now));
  const time = clockTime(formatDateTimeInZone(now, zone).slice(-5), format.time);
  return (
    <div class={styles.preview} aria-live="polite">
      <span>
        {zoneName(zone).split('/').at(-1)} {offset}
      </span>
      <strong>
        {day} · {time}
      </strong>
    </div>
  );
}

export function CalendarSettings(props: Props) {
  const { zone, format, dirty, saving, save, setDraft } = useCalendarDraft(props);
  const fields = useRef<HTMLFieldSetElement>(null);
  const browser = browserPreview(zone, format);
  function reset() {
    setDraft(null);
    fields.current?.focus({ preventScroll: true });
  }
  return (
    <form
      id="calendar-settings"
      class={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <CalendarPreview zone={zone} format={format} />
      <fieldset
        ref={fields}
        tabIndex={-1}
        aria-label={t('Date and time formats')}
        class={styles.fields}
        disabled={saving}
      >
        <ZoneSelect value={zone} change={(next) => setDraft({ zone: next, format })} />
        <FormatFields format={format} change={(next) => setDraft({ zone, format: next })} />
      </fieldset>

      <div class={styles.actions} data-visible={dirty ? 'true' : 'false'}>
        <button type="button" disabled={saving || !dirty} onClick={reset}>
          {t('Cancel')}
        </button>
        <button type="submit" disabled={saving || !dirty || !isValidTimeZone(zone)}>
          {t(saving ? 'Saving…' : 'Save')}
        </button>
      </div>

      <button
        class={styles.preset}
        disabled={!browser.different || saving}
        type="button"
        onClick={() => {
          setDraft({ zone: browser.zone, format: browser.format });
          fields.current?.focus({ preventScroll: true });
        }}
      >
        {t('Use browser settings')}
        <small>{browser.description}</small>
      </button>
    </form>
  );
}
