import { cx } from '@linaria/core';
import { t } from '../i18n/register.js';
import { RouteLink } from '../ui/RouteLink.js';
import { spotlightTarget } from './FirstDayGuide.styles.js';
import * as styles from './MonthGrid.styles.js';
import {
  calendarDate,
  iso,
  oneDay,
  rangeTitle,
  shift,
  shortDate,
  pointSummary,
  signed,
  weekStart,
  weekdayNames,
  type Route,
} from './model.js';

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

export interface MonthGridProps {
  route: Route;
  monthStart: Date;
  monthEnd: Date;
  todayIso: string;
  totals: ReadonlyMap<string, number>;
  spotlightWeekIso?: string | null | undefined;
}

function DateCell({
  date,
  route,
  todayIso,
  total,
}: {
  date: Date;
  route: Route;
  todayIso: string;
  total: number | undefined;
}) {
  const key = iso(date);
  const selected = key === iso(route.anchor);
  return (
    <RouteLink
      route={{ ...route, anchor: date, screen: 'journal' }}
      className={cx(styles.dateCell, selected && styles.dateSelected)}
      dataDate={key}
      ariaLabel={dayAriaLabel(date, total)}
      ariaCurrent={key === todayIso ? 'date' : undefined}
    >
      <span class={styles.dateNum}>{date.getUTCDate()}</span>
      {total !== undefined && (
        <span class={cx(styles.datePoints, total < 0 && styles.datePointsNegative, 'date-points')}>
          {signed(total)}
        </span>
      )}
    </RouteLink>
  );
}

export function MonthGrid({
  route,
  monthStart,
  monthEnd,
  todayIso,
  totals,
  spotlightWeekIso = null,
}: MonthGridProps) {
  const weekdays = weekdayNames();
  const weeks = monthWeeks(monthStart, monthEnd);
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
      {weeks.map((monday) => {
        const mondayIso = iso(monday);
        const anchor = weekAnchor(monday, monthStart, route.anchor);
        const label = t('Week {range}', { range: rangeTitle('week', monday, shift(monday, 6)) });
        return (
          <div key={mondayIso} class={styles.weekRow}>
            <RouteLink
              route={{ ...route, view: 'week', anchor, monthAnchor: monthStart, screen: 'period' }}
              className={cx(
                styles.weekBookmark,
                'week-bookmark',
                spotlightWeekIso === mondayIso && spotlightTarget,
              )}
              dataWeek={mondayIso}
              ariaLabel={label}
              title={label}
              ariaCurrent={activeWeek === +monday ? 'true' : undefined}
            >
              {weekNumber(monday)}
            </RouteLink>
            <div class={styles.dateGrid}>
              {Array.from({ length: 7 }, (_, offset) => {
                const date = shift(monday, offset);
                if (date < monthStart || date > monthEnd) {
                  return <span key={offset} />;
                }
                return (
                  <DateCell
                    key={iso(date)}
                    date={date}
                    route={route}
                    todayIso={todayIso}
                    total={totals.get(iso(date))}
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
