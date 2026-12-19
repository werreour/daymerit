import { calendarFormat } from './preferences.js';
import { displayLocale } from '../../shared/i18n/languages.js';
import { cx } from '@linaria/core';
import type { RefObject } from 'preact';
import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Activity } from '../api/calendar.js';
import { decimalFormatter, integerFormatter } from '../i18n/formatters.js';
import { getLanguage, t } from '../i18n/register.js';
import { actionButton } from '../ui/controls.styles.js';
import { DEFAULT_TARGET, dailyTarget, periodTarget } from '../../shared/targets.js';
import { sessionStore } from '../stores/index.js';
import { RouteLink, type RouteLinkProps } from '../ui/RouteLink.js';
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
  eventTime,
  type Route,
} from './model.js';
import { dayAriaLabel } from './MonthGrid.js';
import * as styles from './PeriodViews.styles.js';
import { panelEyebrow, panelNote, panelTitle } from './SidePanel.styles.js';

const LOADING_INDICATOR_DELAY_MS = 200;

export interface EventPagination {
  windowKey: string | null;
  rowCounts: readonly number[] | null;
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

function PeriodLink({ example, ...props }: RouteLinkProps & { example: boolean }) {
  if (example) {
    return (
      <span class={props.className} aria-label={props.ariaLabel}>
        {props.children}
      </span>
    );
  }
  return <RouteLink {...props} />;
}

function EventRows({ route, list, example }: { route: Route; list: Activity[]; example: boolean }) {
  const showDateHeading = panelKind(route) !== 'journal';
  return (
    <>
      {' '}
      {groupByDate(list).map((group) => (
        <div key={group.date} style={{ display: 'contents' }}>
          {showDateHeading && <h4 class={styles.eventDate}>{shortDate(new Date(group.date))}</h4>}
          <ul class={cx(styles.eventList, !showDateHeading && styles.eventListNoTopBorder)}>
            {group.items.map((event) => (
              <li key={event.id}>
                <PeriodLink
                  example={example}
                  route={{ ...route, anchor: new Date(event.date), screen: 'event', event }}
                  className={cx(styles.eventRow, 'event-row')}
                  dataEvent={event.id}
                >
                  <time class={styles.eventTime} data-clock={calendarFormat.value?.time}>
                    {eventTime(event.time)}
                  </time>
                  <span class={styles.eventTitle}>{event.title}</span>
                  <span
                    class={cx(
                      styles.eventPoints,
                      event.points < 0 && styles.eventPointsNegative,
                      event.points === 0 && styles.eventPointsNeutral,
                    )}
                  >
                    {signed(event.points)}
                  </span>
                </PeriodLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function ActivityLoading({
  journal,
  rowCounts,
  visible,
}: {
  journal: boolean;
  rowCounts: readonly number[];
  visible: boolean;
}) {
  if (!sessionStore.compact.value) {
    return visible ? (
      <p class={cx(panelNote, styles.panelReveal)} role="status">
        {t('Loading your calendar…')}
      </p>
    ) : null;
  }
  return (
    <div
      role="status"
      class={cx(styles.activityLoading, visible && styles.panelReveal)}
      style={visible ? undefined : { visibility: 'hidden' }}
    >
      <p>{t('Loading your calendar…')}</p>
      <div aria-hidden="true">
        {rowCounts.map((count, group) => (
          <div key={group} style={{ display: 'contents' }}>
            {!journal && (
              <h4 class={styles.eventDate}>
                <span class={styles.skeletonDate} />
              </h4>
            )}
            <ul class={cx(styles.eventList, journal && styles.eventListNoTopBorder)}>
              {Array.from({ length: count }, (_, row) => (
                <li key={row}>
                  <div class={cx(styles.eventRow, styles.skeletonRow)}>
                    <span />
                    <span />
                    <span />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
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
  const knownEmpty = pagination.rowCounts?.length === 0;
  const showLoading = useDelayedLoading(pagination.loading && !knownEmpty, pagination.windowKey);
  const revealAsync = useAsyncReveal(pagination.windowKey, pagination.loading);

  if (!list.length) {
    if (pagination.loading) {
      if (knownEmpty) {
        return <p class={panelNote}>{t('No entries yet.')}</p>;
      }
      return (
        <ActivityLoading
          journal={panelKind(route) === 'journal'}
          rowCounts={pagination.rowCounts ?? [3]}
          visible={showLoading}
        />
      );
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
      <p class={cx(panelNote, revealAsync && !knownEmpty && styles.panelReveal)}>
        {t('No entries yet.')}
      </p>
    );
  }
  return (
    <div
      key={pagination.windowKey ?? 'events'}
      class={revealAsync ? styles.panelReveal : undefined}
    >
      <EventRows route={route} list={list} example={false} />
      <EventLoadSentinel pagination={pagination} />
    </div>
  );
}

export function JournalPanel({
  route,
  events,
  pagination,
  hideHeading = false,
}: {
  route: Route;
  events: Activity[];
  pagination: EventPagination | 'example';
  hideHeading?: boolean | undefined;
}) {
  const date = iso(route.anchor);
  const filtered = events.filter((event) => event.date === date);
  return (
    <>
      {!hideHeading && (
        <>
          <p class={panelEyebrow}>{shortDate(route.anchor)}</p>
          <h2 class={panelTitle}>{t('Activity log')}</h2>
        </>
      )}
      {pagination === 'example' ? (
        <EventRows route={route} list={filtered} example />
      ) : (
        <EventGroups route={route} list={filtered} pagination={pagination} />
      )}
    </>
  );
}

export function EventDetailPanel({
  route,
  error,
  onRetry,
  hideHeading = false,
}: {
  route: Route;
  error?: string | null | undefined;
  onRetry?: (() => void) | undefined;
  hideHeading?: boolean | undefined;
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
      {!hideHeading ? (
        <>
          <p class={panelEyebrow}>{`${shortDate(route.anchor)} · ${eventTime(event.time)}`}</p>
          <h2 class={panelTitle}>{event.title}</h2>
        </>
      ) : (
        <p class={styles.detailMeta}>{`${shortDate(route.anchor)} · ${eventTime(event.time)}`}</p>
      )}
      <span
        class={cx(
          styles.eventPoints,
          styles.detailPoints,
          event.points < 0 && styles.eventPointsNegative,
          event.points < 0 && styles.detailPointsNegative,
          event.points === 0 && styles.eventPointsNeutral,
          event.points === 0 && styles.detailPointsNeutral,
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

export const StatsPanel = memo(function StatsPanel({
  view,
  startIso,
  endIso,
  language,
  totals,
  example = false,
  title = 'Statistics',
  hideHeading = false,
}: {
  view: Route['view'];
  startIso: string;
  endIso: string;
  language: string;
  totals: ReadonlyMap<string, number>;
  example?: boolean;
  title?: string;
  hideHeading?: boolean | undefined;
}) {
  void language;
  const start = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  let total = 0;
  for (const [date, points] of totals) {
    if (date >= startIso && date <= endIso) {
      total += points;
    }
  }
  const locale = displayLocale(getLanguage());
  const target = periodTarget(
    example ? DEFAULT_TARGET : (sessionStore.profile.value?.target ?? DEFAULT_TARGET),
    start,
    end,
  );
  const targetLabel = decimalFormatter(locale).format(target);
  const eyebrow =
    view === 'month'
      ? capitalize(format(start, { month: 'long', year: 'numeric' }))
      : rangeTitle(view, start, end);

  return (
    <>
      {!hideHeading && (
        <>
          <p class={panelEyebrow}>{eyebrow}</p>
          <h2 class={panelTitle}>{t(title)}</h2>
        </>
      )}
      <p class={styles.score}>
        {integerFormatter(locale).format(total).replace('-', '−')}
        <span>{` / ${targetLabel}`}</span>
      </p>
      <p class={panelNote}>{t(scoreLabels[view])}</p>
    </>
  );
});

const WeekChart = memo(function WeekChart({
  view,
  monthAnchorIso,
  example,
  startIso,
  language,
  totals,
}: {
  view: Route['view'];
  monthAnchorIso: string | undefined;
  example: boolean;
  startIso: string;
  language: string;
  totals: ReadonlyMap<string, number>;
}) {
  void language;
  const start = new Date(`${startIso}T00:00:00Z`);
  const monthAnchor = monthAnchorIso ? new Date(`${monthAnchorIso}T00:00:00Z`) : undefined;
  const locale = displayLocale(getLanguage());
  const weekdays = weekdayNames();
  const dates = weekdays.map((_, offset) => shift(start, offset));
  const values = dates.map((date) => totals.get(iso(date)));
  const target = example ? DEFAULT_TARGET : (sessionStore.profile.value?.target ?? DEFAULT_TARGET);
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
          const dayRoute: Route = monthAnchor
            ? { view, anchor: date, monthAnchor, screen: 'journal' }
            : { view, anchor: date, screen: 'journal' };
          return (
            <PeriodLink
              example={example}
              key={iso(date)}
              route={dayRoute}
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
            </PeriodLink>
          );
        })}
      </div>
      <figcaption class={styles.chartCaption}>
        {t('Target · {points} / {period}', {
          points: decimalFormatter(locale).format(target.points),
          period: /^(de|ja|zh)\b/.test(locale)
            ? t({ day: 'Day', week: 'Week', month: 'Month' }[target.period])
            : t({ day: 'Day', week: 'Week', month: 'Month' }[target.period]).toLocaleLowerCase(
                locale,
              ),
        })}
      </figcaption>
    </figure>
  );
});

export function PeriodPanel({
  route,
  events,
  totals,
  start,
  end,
  pagination,
  hideHeading = false,
}: {
  route: Route;
  events: Activity[];
  totals: ReadonlyMap<string, number>;
  start: Date;
  end: Date;
  pagination: EventPagination | 'example';
  hideHeading?: boolean | undefined;
}) {
  const example = pagination === 'example';
  const language = getLanguage();
  const lower = iso(start);
  const upper = iso(end);
  const monthAnchorIso = route.monthAnchor ? iso(route.monthAnchor) : undefined;
  const filtered = events.filter(({ date }) => date >= lower && date <= upper);
  return (
    <>
      <StatsPanel
        example={example}
        view={route.view}
        startIso={lower}
        endIso={upper}
        language={language}
        totals={totals}
        title={{ day: 'Day', week: 'Week', month: 'Month' }[route.view]}
        hideHeading={hideHeading}
      />
      {route.view === 'week' && (
        <WeekChart
          example={example}
          view={route.view}
          monthAnchorIso={monthAnchorIso}
          startIso={lower}
          language={language}
          totals={totals}
        />
      )}
      <h3 class={styles.periodEventsTitle}>{t('Activities')}</h3>
      {example ? (
        <EventRows route={route} list={filtered} example />
      ) : (
        <EventGroups route={route} list={filtered} pagination={pagination} />
      )}
    </>
  );
}
