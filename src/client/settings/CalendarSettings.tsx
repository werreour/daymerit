import { PreferencePicker } from './PreferencePicker.js';
import { useMemo, useRef, useState } from 'preact/hooks';
import { calendarFormatSchema, type CalendarFormat } from '../../shared/calendar-format.js';
import { isValidTimeZone } from '../../shared/time-zone.js';
import type { Profile } from '../api/account.js';
import { calendarDayFormatter } from '../calendar/model.js';
import { browserCalendarFormat, browserTimeZone } from '../calendar/preferences.js';
import { getLocale, t } from '../i18n/register.js';
import { sessionStore } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './CalendarSettings.styles.js';
import {
  periods,
  summaryCopy,
  targetDisclosure,
  targetPanel,
  targetTitle,
} from './TargetSettings.styles.js';

interface Props {
  profile: Profile;
  onError: (error: unknown) => void;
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
  const local = isValidTimeZone(value)
    ? new Intl.DateTimeFormat(getLocale(), { timeZone: value, timeZoneName: 'shortOffset' })
        .formatToParts(new Date())
        .find((part) => part.type === 'timeZoneName')?.value
    : undefined;
  if (zones.length) {
    return (
      <PreferencePicker
        id="calendar-zone"
        label={t('Time zone')}
        detail={local}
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

function FormatFields({
  format,
  change,
}: {
  format: CalendarFormat;
  change: (format: CalendarFormat) => void;
}) {
  const options = {
    date: {
      dmy: calendarDayFormatter('dmy').format(example),
      mdy: calendarDayFormatter('mdy').format(example),
      ymd: calendarDayFormatter('ymd').format(example),
    },
    time: times,
    weekStart: { monday: t('Monday'), sunday: t('Sunday') },
  };
  const labels = { date: t('Date format'), time: t('Time format'), weekStart: t('Week starts on') };
  return (
    <>
      <PreferencePicker
        id="calendar-date"
        label={labels.date}
        value={format.date}
        options={Object.entries(options.date)}
        onSelect={(date) => change(calendarFormatSchema.parse({ ...format, date }))}
      />
      {(['time', 'weekStart'] as const).map((field) => (
        <section key={field} class={styles.choice}>
          <span id={`calendar-${field}-label`}>{labels[field]}</span>
          <div
            id={`calendar-${field}`}
            class={periods}
            role="group"
            aria-labelledby={`calendar-${field}-label`}
          >
            {Object.entries(options[field]).map(([key, title]) => (
              <button
                type="button"
                key={key}
                value={key}
                aria-pressed={format[field] === key}
                onClick={() => change(calendarFormatSchema.parse({ ...format, [field]: key }))}
              >
                {title}
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function CalendarForm({ profile, onError, close }: Props & { close: () => void }) {
  const saved = profile.calendar_format ?? browserCalendarFormat();
  const [format, setFormat] = useState(saved);
  const [zone, setZone] = useState(profile.time_zone ?? browserTimeZone());
  const [saving, setSaving] = useState(false);
  const lifetime = useAbortLifetime();
  const formatChanged =
    !profile.calendar_format ||
    saved.date !== format.date ||
    saved.time !== format.time ||
    saved.weekStart !== format.weekStart;
  const zoneChanged = zone !== profile.time_zone;
  const save = async () => {
    const signal = lifetime.getSignal();
    if (saving || signal.aborted || !isValidTimeZone(zone)) {
      return;
    }
    setSaving(true);
    try {
      await sessionStore.saveProfile({
        expectedAccount: profile.id,
        signal,
        ...(formatChanged ? { calendarFormat: format } : {}),
        ...(zoneChanged ? { timeZone: zone } : {}),
      });
      if (!signal.aborted) {
        if (zoneChanged || (profile.calendar_format?.weekStart ?? 'monday') !== format.weekStart) {
          void sessionStore.refresh();
        }
        close();
      }
    } catch (error) {
      if (!signal.aborted) {
        onError(error);
        setSaving(false);
      }
    }
  };
  return (
    <form
      class={targetPanel}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset class={styles.fields} disabled={saving}>
        <ZoneSelect value={zone} change={setZone} />
        <FormatFields format={format} change={setFormat} />
        <div>
          <button
            type="button"
            onClick={() => {
              setZone(browserTimeZone() || zone);
              setFormat(browserCalendarFormat());
            }}
          >
            {t('Use browser settings')}
          </button>
          <button
            type="submit"
            disabled={(!zoneChanged && !formatChanged) || !isValidTimeZone(zone)}
          >
            {t(saving ? 'Saving…' : 'Save')}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function CalendarSettings(props: Props) {
  const summary = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const zone = props.profile.time_zone ?? browserTimeZone();
  return (
    <details
      id="calendar-settings"
      class={targetDisclosure}
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary ref={summary}>
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 3v4m10-4v4M3 10h18" />
        </svg>
        <div class={summaryCopy}>
          <h3 class={targetTitle}>{t('Date and time')}</h3>
          <span class={styles.zone}>{zoneName(zone).split('/').at(-1)}</span>
        </div>
        <svg class={icon} aria-hidden="true">
          <use href="#icon-down" />
        </svg>
      </summary>
      {expanded && (
        <CalendarForm
          {...props}
          close={() => {
            setExpanded(false);
            summary.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </details>
  );
}
