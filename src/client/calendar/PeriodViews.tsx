import { cx } from '@linaria/core';
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Activity } from '../api/calendar.js';
import { t } from '../i18n/register.js';
import { actionButton } from '../ui/controls.styles.js';
import { DEFAULT_TARGET, dailyTarget, periodTarget } from '../../shared/targets.js';
import { sessionStore } from '../stores/index.js';
import { getLocale } from '../i18n/register.js';
import { RouteLink } from '../ui/RouteLink.js';
import {
  capitalize,
  format,
  iso,
  panelKind,
  rangeTitle,
  scoreLabels,
  shift,
  shortDate,
  signed,
  weekdayNames,
  type Route,
} from './model.js';
import { dayAriaLabel } from './MonthGrid.js';
import * as styles from './PeriodViews.styles.js';
import { panelEyebrow, panelNote, panelTitle } from './SidePanel.styles.js';

const LOADING_INDICATOR_DELAY_MS = 200;

export interface EventPagination {
  windowKey: string | null;
  knownEmpty: boolean;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  scrollRootRef: RefObject<HTMLElement | null>;
  onLoadMore: () => void;
  onRetry: () => void;
}

function useDelayedLoading(active: boolean, resetKey: string | null): boolean {
  const [shownKey, setShownKey] = useState<string | null>(null);

  useEffect(() => {
    setShownKey(null);
    if (!active || resetKey === null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setShownKey(resetKey);
    }, LOADING_INDICATOR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active, resetKey]);

  return active && resetKey !== null && shownKey === resetKey;
}

function useAsyncReveal(windowKey: string | null, loading: boolean): boolean {
  const loadedFromAsyncRef = useRef<string | null>(null);
  if (loading && windowKey !== null) {
    loadedFromAsyncRef.current = windowKey;
  } else if (windowKey !== null && loadedFromAsyncRef.current !== windowKey) {
    loadedFromAsyncRef.current = null;
  }
  return !loading && windowKey !== null && loadedFromAsyncRef.current === windowKey;
}

interface EventGroup {
  date: string;
  items: Activity[];
}

function groupByDate(list: Activity[]): EventGroup[] {
  const groups: EventGroup[] = [];
  for (const event of list) {
    const last = groups.at(-1);
    if (last && last.date === event.date) {
      last.items.push(event);
    } else {
      groups.push({ date: event.date, items: [event] });
    }
  }
  return groups;
}

function EventLoadSentinel({ pagination }: { pagination: EventPagination }) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { windowKey, hasMore, loadingMore, error, scrollRootRef, onLoadMore, onRetry } = pagination;
  const showLoadingMore = useDelayedLoading(loadingMore, windowKey);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || loadingMore || error || typeof IntersectionObserver !== 'function') {
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { root: scrollRootRef.current, rootMargin: '0px 0px 120px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, error, scrollRootRef, onLoadMore]);

  if (!hasMore && !loadingMore && !error) {
    return null;
  }
  return (
    <div ref={sentinelRef} data-events-sentinel="">
      {showLoadingMore && (
        <p class={cx(panelNote, styles.panelReveal)} role="status">
          {t('Loading your calendar…')}
        </p>
      )}
      {error && !loadingMore && (
        <div class={styles.panelError} role="alert">
          <p>{t(error)}</p>
          <button type="button" class={cx(actionButton, styles.retryAction)} onClick={onRetry}>
            {t('Try again')}
          </button>
        </div>
      )}
    </div>
  );
}

function EventGroups({
  route,
  list,
  pagination,
}: {
  route: Route;
  list: Activity[];
  pagination: EventPagination;
}) {
  const showLoading = useDelayedLoading(
    pagination.loading && !pagination.knownEmpty,
    pagination.windowKey,
  );
  const revealAsync = useAsyncReveal(pagination.windowKey, pagination.loading);

  if (!list.length) {
    if (pagination.loading) {
      if (pagination.knownEmpty) {
        return <p class={panelNote}>{t('No entries yet.')}</p>;
      }
      return showLoading ? (
        <p class={cx(panelNote, styles.panelReveal)} role="status">
          {t('Loading your calendar…')}
        </p>
      ) : null;
    }
    if (pagination.error) {
      return (
        <div class={cx(styles.panelError, revealAsync && styles.panelReveal)} role="alert">
          <p>{t(pagination.error)}</p>
          <button
            type="button"
            class={cx(actionButton, styles.retryAction)}
            onClick={pagination.onRetry}
          >
            {t('Try again')}
          </button>
        </div>
      );
    }
    return (
      <p class={cx(panelNote, revealAsync && !pagination.knownEmpty && styles.panelReveal)}>
        {t('No entries yet.')}
      </p>
    );
  }
  const showDateHeading = panelKind(route) !== 'journal';
  return (
    <div
      key={pagination.windowKey ?? 'events'}
      class={revealAsync ? styles.panelReveal : undefined}
    >
      {groupByDate(list).map((group) => (
        <div key={group.date} style={{ display: 'contents' }}>
          {showDateHeading && <h4 class={styles.eventDate}>{shortDate(new Date(group.date))}</h4>}
          <ul class={styles.eventList}>
            {group.items.map((event) => (
              <li key={event.id}>
                <RouteLink
                  route={{ ...route, anchor: new Date(event.date), screen: 'event', event }}
                  className={cx(styles.eventRow, 'event-row')}
                  dataEvent={event.id}
                >
                  <time class={styles.eventTime}>{event.time}</time>
                  <span class={styles.eventTitle}>{event.title}</span>
                  <span
                    class={cx(styles.eventPoints, event.points < 0 && styles.eventPointsNegative)}
                  >
                    {signed(event.points)}
                  </span>
                </RouteLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <EventLoadSentinel pagination={pagination} />
    </div>
  );
}

export function JournalPanel({
  route,
  events,
  pagination,
}: {
  route: Route;
  events: Activity[];
  pagination: EventPagination;
}) {
  const date = iso(route.anchor);
  const filtered = events.filter((event) => event.date === date);
  return (
    <>
      <p class={panelEyebrow}>{shortDate(route.anchor)}</p>
      <h2 class={panelTitle}>{t('Activity log')}</h2>
      <EventGroups route={route} list={filtered} pagination={pagination} />
    </>
  );
}

export function EventDetailPanel({
  route,
  error,
  onRetry,
}: {
  route: Route;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
}) {
  const { event } = route;
  const showLoading = useDelayedLoading(
    !event && !error && Boolean(route.eventId),
    route.eventId ?? null,
  );
  if (!event) {
    if (error && onRetry) {
      return (
        <div class={styles.panelError} role="alert">
          <p>{t(error)}</p>
          <button type="button" class={cx(actionButton, styles.retryAction)} onClick={onRetry}>
            {t('Try again')}
          </button>
        </div>
      );
    }
    return showLoading ? (
      <p class={cx(panelNote, styles.panelReveal)} role="status">
        {t('Loading your calendar…')}
      </p>
    ) : null;
  }
  const fields = [
    ['Context', event.context],
    ['Description', event.description],
  ] as const;

  return (
    <>
      <p class={panelEyebrow}>{`${shortDate(route.anchor)} · ${event.time}`}</p>
      <h2 class={panelTitle}>{event.title}</h2>
      <span
        class={cx(
          styles.eventPoints,
          styles.detailPoints,
          event.points < 0 && styles.eventPointsNegative,
          event.points < 0 && styles.detailPointsNegative,
        )}
      >
        {signed(event.points)}
      </span>
      {fields.map(([label, value]) =>
        value ? (
          <section key={label} class={cx(styles.eventField, 'event-field')}>
            <h3>{t(label)}</h3>
            <p>{value}</p>
          </section>
        ) : null,
      )}
    </>
  );
}

export function StatsPanel({
  route,
  totals,
  start,
  end,
  title = 'Statistics',
}: {
  route: Route;
  totals: ReadonlyMap<string, number>;
  start: Date;
  end: Date;
  title?: string;
}) {
  const lower = iso(start);
  const upper = iso(end);
  let total = 0;
  for (const [date, points] of totals) {
    if (date >= lower && date <= upper) {
      total += points;
    }
  }
  const target = periodTarget(sessionStore.profile.value?.target ?? DEFAULT_TARGET, start, end);
  const targetLabel = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(
    target,
  );
  const eyebrow =
    route.view === 'month'
      ? capitalize(format(start, { month: 'long', year: 'numeric' }))
      : rangeTitle(route.view, start, end);

  return (
    <>
      <p class={panelEyebrow}>{eyebrow}</p>
      <h2 class={panelTitle}>{t(title)}</h2>
      <p class={styles.score}>
        {new Intl.NumberFormat(getLocale()).format(total).replace('-', '−')}
        <span>{` / ${targetLabel}`}</span>
      </p>
      <p class={panelNote}>{t(scoreLabels[route.view])}</p>
    </>
  );
}

function WeekChart({
  route,
  start,
  totals,
}: {
  route: Route;
  start: Date;
  totals: ReadonlyMap<string, number>;
}) {
  const weekdays = weekdayNames();
  const dates = weekdays.map((_, offset) => shift(start, offset));
  const values = dates.map((date) => totals.get(iso(date)));
  const target = sessionStore.profile.value?.target ?? DEFAULT_TARGET;
  const targets = dates.map((date) => dailyTarget(target, date));
  const minimum = Math.min(0, ...values.map((value) => value ?? 0));
  const maximum = Math.max(
    ...targets.map((value) => value * 1.15),
    ...values.map((value) => value ?? 0),
  );
  const position = (value: number) => ((value - minimum) / (maximum - minimum)) * 100;
  const zero = position(0);

  return (
    <figure class={styles.weekFigure}>
      <div
        class={cx(styles.weekChart, 'week-chart')}
        role="group"
        aria-label={t('Daily points and target')}
        style={{
          '--zero-line': `${zero}%`,
        }}
      >
        {dates.map((date, offset) => {
          const value = values[offset];
          return (
            <RouteLink
              key={iso(date)}
              route={{ ...route, anchor: date, screen: 'journal' }}
              className={styles.chartDay}
              ariaLabel={dayAriaLabel(date, value)}
            >
              <span
                class={styles.chartPlot}
                style={{ '--target-line': `${position(targets[offset] ?? 0)}%` }}
              >
                {value !== undefined && (
                  <span
                    class={cx(styles.chartBar, value < 0 && styles.chartBarNegative)}
                    style={{
                      bottom: `${Math.min(zero, position(value))}%`,
                      height: `${Math.abs(position(value) - zero)}%`,
                    }}
                  />
                )}
              </span>
              <span class={styles.chartWeekday}>{weekdays[offset] ?? ''}</span>
              <span class={styles.chartValue}>{value === undefined ? '—' : signed(value)}</span>
            </RouteLink>
          );
        })}
      </div>
      <figcaption class={styles.chartCaption}>
        {t('Target · {points} / {period}', {
          points: new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(
            target.points,
          ),
          period: /^(de|ja|zh)\b/.test(getLocale())
            ? t({ day: 'Day', week: 'Week', month: 'Month' }[target.period])
            : t({ day: 'Day', week: 'Week', month: 'Month' }[target.period]).toLocaleLowerCase(
                getLocale(),
              ),
        })}
      </figcaption>
    </figure>
  );
}

export function PeriodPanel({
  route,
  events,
  totals,
  start,
  end,
  pagination,
}: {
  route: Route;
  events: Activity[];
  totals: ReadonlyMap<string, number>;
  start: Date;
  end: Date;
  pagination: EventPagination;
}) {
  const lower = iso(start);
  const upper = iso(end);
  const filtered = events.filter(({ date }) => date >= lower && date <= upper);
  return (
    <>
      <StatsPanel
        route={route}
        totals={totals}
        start={start}
        end={end}
        title={{ day: 'Day', week: 'Week', month: 'Month' }[route.view]}
      />
      {route.view === 'week' && <WeekChart route={route} start={start} totals={totals} />}
      <h3 class={styles.periodEventsTitle}>{t('Activities')}</h3>
      <EventGroups route={route} list={filtered} pagination={pagination} />
    </>
  );
}
