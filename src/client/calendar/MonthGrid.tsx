import { cx } from '@linaria/core';
import { memo } from 'preact/compat';
import { useMemo } from 'preact/hooks';
import { getLanguage, t } from '../i18n/register.js';
import { RouteLink } from '../ui/RouteLink.js';
import { spotlightTarget } from './FirstDayGuide.styles.js';
import * as styles from './MonthGrid.styles.js';
import {
  calendarDate,
  iso,
  oneDay,
  pointSummary,
  rangeTitle,
  shift,
  shortDate,
  signed,
  weekStart,
  weekdayNames,
  type Route,
  type View,
} from './model.js';
import { formatRouteHref } from './route-url.js';

export function dayAriaLabel(date: Date, total: number | undefined): string {
  const dateLabel = shortDate(date);
  return total === undefined
    ? t('{date}, no entries', { date: dateLabel })
    : t('{date}, {summary}', { date: dateLabel, summary: pointSummary(total) });
}

function weekNumber(monday: Date): number {
  const thursday = shift(monday, 3);
  const firstDay = calendarDate(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((+thursday - +firstDay) / (7 * oneDay)) + 1;
}

export function weekAnchor(monday: Date, monthStart: Date, routeAnchor: Date): Date {
  if (monday <= routeAnchor && routeAnchor <= shift(monday, 6)) {
    return routeAnchor;
  }
  return monday < monthStart ? monthStart : monday;
}

export function monthWeeks(start: Date, end: Date): Date[] {
  const weeks: Date[] = [];
  for (let monday = weekStart(start); monday <= end; monday = shift(monday, 7)) {
    weeks.push(monday);
  }
  return weeks;
}

interface DaySlot {
  key: string;
  dayNum: number;
  dateLabel: string;
}

interface WeekRowModel {
  monday: Date;
  mondayIso: string;
  weekNum: number;
  label: string;
  days: (DaySlot | null)[];
}

export interface MonthGridProps {
  route: Route;
  monthStart: Date;
  monthEnd: Date;
  todayIso: string;
  totals: ReadonlyMap<string, number>;
  spotlightWeekIso?: string | null | undefined;
}

const DateCell = memo(function DateCell({
  dateKey,
  dayNum,
  dateLabel,
  view,
  monthAnchorIso,
  language,
  selected,
  isToday,
  total,
}: {
  dateKey: string;
  dayNum: number;
  dateLabel: string;
  view: View;
  monthAnchorIso: string | undefined;
  language: string;
  selected: boolean;
  isToday: boolean;
  total: number | undefined;
}) {
  const { cellRoute, href } = useMemo(() => {
    const anchor = new Date(`${dateKey}T00:00:00Z`);
    const route: Route = monthAnchorIso
      ? { view, anchor, monthAnchor: new Date(`${monthAnchorIso}T00:00:00Z`), screen: 'journal' }
      : { view, anchor, screen: 'journal' };
    return { cellRoute: route, href: formatRouteHref(route) };
  }, [view, dateKey, monthAnchorIso]);
  const ariaLabel = useMemo(() => {
    void language;
    return total === undefined
      ? t('{date}, no entries', { date: dateLabel })
      : t('{date}, {summary}', { date: dateLabel, summary: pointSummary(total) });
  }, [language, dateLabel, total]);
  return (
    <RouteLink
      route={cellRoute}
      href={href}
      className={cx(styles.dateCell, selected && styles.dateSelected)}
      dataDate={dateKey}
      ariaLabel={ariaLabel}
      ariaCurrent={isToday ? 'date' : undefined}
    >
      <span class={styles.dateNum}>{dayNum}</span>
      {total !== undefined && (
        <span class={cx(styles.datePoints, total < 0 && styles.datePointsNegative, 'date-points')}>
          {signed(total)}
        </span>
      )}
    </RouteLink>
  );
});

const WeekBookmark = memo(function WeekBookmark({
  mondayIso,
  weekNum,
  label,
  anchorIso,
  monthStartIso,
  active,
  spotlight,
}: {
  mondayIso: string;
  weekNum: number;
  label: string;
  anchorIso: string;
  monthStartIso: string;
  active: boolean;
  spotlight: boolean;
}) {
  const { weekRoute, href } = useMemo(() => {
    const route: Route = {
      view: 'week',
      anchor: new Date(`${anchorIso}T00:00:00Z`),
      monthAnchor: new Date(`${monthStartIso}T00:00:00Z`),
      screen: 'period',
    };
    return { weekRoute: route, href: formatRouteHref(route) };
  }, [anchorIso, monthStartIso]);
  return (
    <RouteLink
      route={weekRoute}
      href={href}
      className={cx(styles.weekBookmark, 'week-bookmark', spotlight && spotlightTarget)}
      dataWeek={mondayIso}
      ariaLabel={label}
      title={label}
      ariaCurrent={active ? 'true' : undefined}
    >
      {weekNum}
    </RouteLink>
  );
});

function buildMonthModel(
  monthStartIso: string,
  monthEndIso: string,
): { weekdays: readonly string[]; weeks: WeekRowModel[] } {
  const monthStart = new Date(`${monthStartIso}T00:00:00Z`);
  const monthEnd = new Date(`${monthEndIso}T00:00:00Z`);
  const weekdays = weekdayNames();
  const weeks = monthWeeks(monthStart, monthEnd).map((monday) => {
    const mondayIso = iso(monday);
    const label = t('Week {range}', { range: rangeTitle('week', monday, shift(monday, 6)) });
    const days: (DaySlot | null)[] = Array.from({ length: 7 }, (_, offset) => {
      const date = shift(monday, offset);
      if (date < monthStart || date > monthEnd) {
        return null;
      }
      return {
        key: iso(date),
        dayNum: date.getUTCDate(),
        dateLabel: shortDate(date),
      };
    });
    return { monday, mondayIso, weekNum: weekNumber(monday), label, days };
  });
  return { weekdays, weeks };
}

export function MonthGrid({
  route,
  monthStart,
  monthEnd,
  todayIso,
  totals,
  spotlightWeekIso = null,
}: MonthGridProps) {
  const language = getLanguage();
  const monthStartIso = iso(monthStart);
  const monthEndIso = iso(monthEnd);
  const { weekdays, weeks } = useMemo(() => {
    void language;
    return buildMonthModel(monthStartIso, monthEndIso);
  }, [monthStartIso, monthEndIso, language]);
  const selectedIso = iso(route.anchor);
  const monthAnchorIso = route.monthAnchor ? iso(route.monthAnchor) : undefined;
  const activeWeek = route.view === 'week' ? +weekStart(route.anchor) : null;

  return (
    <div>
      <div class={styles.dateGrid}>
        {weekdays.map((name, index) => (
          <span key={index} class={styles.weekday}>
            {name}
          </span>
        ))}
      </div>
      {weeks.map((week) => {
        const anchorIso = iso(weekAnchor(week.monday, monthStart, route.anchor));
        return (
          <div key={week.mondayIso} class={styles.weekRow}>
            <WeekBookmark
              mondayIso={week.mondayIso}
              weekNum={week.weekNum}
              label={week.label}
              anchorIso={anchorIso}
              monthStartIso={monthStartIso}
              active={activeWeek === +week.monday}
              spotlight={spotlightWeekIso === week.mondayIso}
            />
            <div class={styles.dateGrid}>
              {week.days.map((day, offset) => {
                if (!day) {
                  return <span key={offset} />;
                }
                return (
                  <DateCell
                    key={day.key}
                    dateKey={day.key}
                    dayNum={day.dayNum}
                    dateLabel={day.dateLabel}
                    view={route.view}
                    monthAnchorIso={monthAnchorIso}
                    language={language}
                    selected={day.key === selectedIso}
                    isToday={day.key === todayIso}
                    total={totals.get(day.key)}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
