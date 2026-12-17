import { hasOpenModalSheet } from '../ui/modal-stack.js';
import { cx } from '@linaria/core';
import type { RefObject } from 'preact';
import { calendarFormat } from './preferences.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import {
  CALENDAR_PAGE_DEFAULT_LIMIT,
  calendarMonthRange,
  type CalendarDaySummary,
} from '../../shared/calendar-api.js';
import { getLanguage, t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore, type RouteState } from '../stores/index.js';
import { icon, iconButton, sheetHandle } from '../ui/controls.styles.js';
import { isTouchInputMode } from '../ui/interactions.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { isFirstDayDismissed, qualifiesForFirstDay } from './FirstDayGuide.js';
import {
  bounds,
  capitalize,
  eventWindowForRoute,
  format,
  iso,
  panelKind,
  rangeTitle,
  shortDate,
  weekStart,
  type EventWindow,
  type Route,
  type Screen,
} from './model.js';
import {
  EventDetailPanel,
  JournalPanel,
  PeriodPanel,
  StatsPanel,
  type EventPagination,
} from './PeriodViews.js';
import { RubricPanel } from './RubricPanel.js';
import * as styles from './SidePanel.styles.js';

function restoreClosedPanelFocus(previous: Route, previousKind: Screen) {
  let target: HTMLElement | null;
  if (previousKind === 'rubric') {
    target = document.getElementById('rubric-link');
  } else if (previousKind === 'stats') {
    target = document.getElementById('month-link');
  } else if (previousKind === 'period') {
    target =
      previous.view === 'week'
        ? document.querySelector<HTMLElement>(
            `#dates [data-week="${iso(weekStart(previous.anchor))}"]`,
          )
        : document.getElementById('month-link');
  } else {
    target = document.querySelector<HTMLElement>(`#dates [data-date="${iso(previous.anchor)}"]`);
  }
  (target ?? document.getElementById('pick-month'))?.focus({ preventScroll: true });
}

function findEventLink(page: HTMLElement, eventId: string): HTMLElement | null {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return page.querySelector<HTMLElement>(`[data-event="${CSS.escape(eventId)}"]`);
  }
  for (const link of page.querySelectorAll<HTMLElement>('[data-event]')) {
    if (link.dataset.event === eventId) {
      return link;
    }
  }
  return null;
}

function firstPageCounts(
  window: EventWindow | null,
  overviewMonth: string | null,
  days: readonly CalendarDaySummary[],
): number[] | null {
  if (!window || !overviewMonth) {
    return null;
  }
  const range = calendarMonthRange(overviewMonth, calendarFormat.value?.weekStart);
  if (window.from < range.from || window.to > range.to) {
    return null;
  }
  // Match the newest-first event page, including a partial day at the page boundary.
  const selected = days.filter(({ date }) => date >= window.from && date <= window.to);
  const counts: number[] = [];
  let remaining = CALENDAR_PAGE_DEFAULT_LIMIT;
  for (const { count } of selected.sort((a, b) => b.date.localeCompare(a.date))) {
    const rows = Math.min(count, remaining);
    counts.push(rows);
    remaining -= rows;
    if (remaining === 0) {
      break;
    }
  }
  return counts;
}

function routeDestinationKey(route: Route): string {
  return `${panelKind(route)}|${route.view}|${iso(route.anchor)}|${route.eventId ?? route.event?.id ?? ''}`;
}

function usePanelPagination(route: Route, scrollRootRef: RefObject<HTMLElement | null>) {
  const eventWindow = calendarStore.eventWindow.value;
  const overviewMonth = calendarStore.overviewMonth.value;
  const totals = calendarStore.totals.value;
  const overviewDays = calendarStore.overviewDays.value;
  const weekStart = calendarFormat.value?.weekStart;
  const targetWindow = useMemo(() => eventWindowForRoute(route, weekStart), [route, weekStart]);
  const windowMatches = targetWindow !== null && eventWindow.key === targetWindow.key;
  const events = windowMatches ? eventWindow.events : [];
  const eventsLoading = targetWindow !== null && (eventWindow.loading || !windowMatches);
  const eventsLoadingMore = windowMatches && eventWindow.loadingMore;
  const eventsHasMore = windowMatches && eventWindow.nextCursor !== null;
  const eventsError = windowMatches ? eventWindow.error : null;
  const handleLoadMore = useCallback(() => {
    void calendarStore.loadMoreEvents();
  }, []);
  const pagination = useMemo<EventPagination>(
    () => ({
      windowKey: targetWindow?.key ?? null,
      rowCounts: firstPageCounts(targetWindow, overviewMonth, overviewDays),
      loading: eventsLoading,
      loadingMore: eventsLoadingMore,
      hasMore: eventsHasMore,
      error: eventsError,
      scrollRootRef,
      onLoadMore: handleLoadMore,
      onRetry: calendarStore.retryEvents,
    }),
    [
      targetWindow,
      overviewMonth,
      overviewDays,
      eventsLoading,
      eventsLoadingMore,
      eventsHasMore,
      eventsError,
      scrollRootRef,
      handleLoadMore,
    ],
  );
  return { events, pagination, totals };
}

function PanelBody({
  route,
  kind,
  scrollRootRef,
  hideHeading = false,
}: {
  route: Route;
  kind: Screen;
  scrollRootRef: RefObject<HTMLElement | null>;
  hideHeading?: boolean | undefined;
}) {
  const detailError = calendarStore.detailError.value;
  const scoringGuide = sessionStore.scoringGuide.value;
  const language = getLanguage();
  const [start, end] = bounds(route);
  const { events, pagination, totals } = usePanelPagination(route, scrollRootRef);
  switch (kind) {
    case 'rubric':
      return <RubricPanel scoringGuide={scoringGuide} hideHeading={hideHeading} />;
    case 'journal':
      return (
        <JournalPanel
          route={route}
          events={events}
          pagination={pagination}
          hideHeading={hideHeading}
        />
      );
    case 'event':
      return (
        <EventDetailPanel
          route={route}
          error={detailError && detailError.eventId === route.eventId ? detailError.message : null}
          onRetry={calendarStore.retryDetail}
          hideHeading={hideHeading}
        />
      );
    case 'stats':
      return (
        <StatsPanel
          view={route.view}
          startIso={iso(start)}
          endIso={iso(end)}
          language={language}
          totals={totals}
          hideHeading={hideHeading}
        />
      );
    case 'period':
      return (
        <PeriodPanel
          route={route}
          events={events}
          totals={totals}
          start={start}
          end={end}
          pagination={pagination}
          hideHeading={hideHeading}
        />
      );
    case 'calendar':
    case 'connect':
      return null;
  }
}

function useSidePanelEffects(
  visible: boolean,
  panelOpen: boolean,
  navState: RouteState,
  compact: boolean,
  refs: {
    panelRef: { current: HTMLElement | null };
    pageRef: { current: HTMLDivElement | null };
    backRef: { current: HTMLButtonElement | null };
  },
) {
  const lastSeqRef = useRef(0);
  const lastDestinationRef = useRef('');
  const animationRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    if (!visible || navState.seq === lastSeqRef.current) {
      return;
    }
    lastSeqRef.current = navState.seq;
    const { previous, animate, restoreFocus } = navState;
    const previousKind = previous ? panelKind(previous) : 'calendar';

    if (!panelOpen) {
      lastDestinationRef.current = '';
      animationRef.current?.cancel();
      animationRef.current = null;
      if (restoreFocus && !isTouchInputMode() && previous && previousKind !== 'calendar') {
        restoreClosedPanelFocus(previous, previousKind);
      }
      return;
    }

    const nextDestination = routeDestinationKey(navState.route);
    const destinationChanged = nextDestination !== lastDestinationRef.current;
    lastDestinationRef.current = nextDestination;
    if (compact && previousKind === 'calendar' && isTouchInputMode()) {
      return;
    }
    if (refs.panelRef.current && destinationChanged && (!compact || previousKind !== 'calendar')) {
      refs.panelRef.current.scrollTop = 0;
    }
    const page = refs.pageRef.current;
    if (
      page &&
      animate &&
      previousKind !== 'calendar' &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      animationRef.current?.cancel();
      animationRef.current = page.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 160,
        easing: 'ease-out',
      });
    }
    if (!restoreFocus || !page || isTouchInputMode()) {
      return;
    }
    const oldEventLink = previous?.eventId ? findEventLink(page, previous.eventId) : null;
    const heading = page.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
    }
    const focusTarget = oldEventLink || (compact ? refs.backRef.current : heading);
    focusTarget?.focus({ preventScroll: true });
  }, [visible, panelOpen, navState, compact, refs.panelRef, refs.pageRef, refs.backRef]);
}

function usePanelEscape(panelOpen: boolean) {
  useEffect(() => {
    if (!panelOpen) {
      return;
    }
    // Menus and comboboxes consume Escape at the target or document before this window fallback.
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !hasOpenModalSheet()
      ) {
        event.preventDefault();
        navigationStore.goBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelOpen]);
}

function panelMobileTitle(route: Route, kind: Screen): string {
  const [start, end] = bounds(route);
  switch (kind) {
    case 'rubric':
      return t('Scoring guide');
    case 'journal':
      return shortDate(route.anchor);
    case 'event':
      return route.event ? route.event.title : '';
    case 'stats':
    case 'period':
      return route.view === 'month'
        ? capitalize(format(start, { month: 'long', year: 'numeric' }))
        : rangeTitle(route.view, start, end).replaceAll('-', '\u2011');
    case 'calendar':
    case 'connect':
      return '';
  }
}

function PanelMobileBar({
  backRef,
  showBack,
  title,
  onBack,
  onClose,
}: {
  backRef: { current: HTMLButtonElement | null };
  showBack: boolean;
  title: string;
  onBack: () => void;
  onClose: () => void;
}) {
  return (
    <div class={styles.panelMobileHeader} data-sheet-handle="">
      <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />
      {showBack && (
        <div class={styles.panelBackRow} data-sheet-handle="">
          <button
            ref={backRef}
            type="button"
            id="back"
            class={styles.panelBackButton}
            onClick={onBack}
          >
            <svg class={icon} aria-hidden="true">
              <use href="#icon-prev" />
            </svg>
            <span>{t('Back')}</span>
          </button>
        </div>
      )}
      <div class={styles.panelTop} data-sheet-handle="">
        {title && <h2 class={styles.panelHeaderTitle}>{title}</h2>}
        <button
          type="button"
          id="panel-close"
          class={`${iconButton} ${styles.panelClose}`}
          aria-label={t('Close')}
          title={t('Close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>
    </div>
  );
}

function FirstDayReturnButton({ visible, onClick }: { visible: boolean; onClick: () => void }) {
  if (!visible) {
    return null;
  }
  return (
    <button type="button" id="first-day-return" class={styles.firstDayReturn} onClick={onClick}>
      <svg class={icon} aria-hidden="true">
        <use href="#icon-prev" />
      </svg>
      <span>{t('First day')}</span>
    </button>
  );
}

function isDirectCalendarPanel(route: Route): boolean {
  return route.screen !== 'event' && !(route.screen === 'journal' && route.view === 'week');
}

interface MobileSidePanelProps {
  visible: boolean;
  panelOpen: boolean;
  navState: RouteState;
  kind: Screen;
  accountKey: string;
  closeToCalendar: () => void;
}

function MobileSidePanel({
  visible,
  panelOpen,
  navState,
  kind,
  accountKey,
  closeToCalendar,
}: MobileSidePanelProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const snapshotRef = useRef<{ route: Route; kind: Screen }>({ route: navState.route, kind });
  const prevAccountRef = useRef(accountKey);
  if (prevAccountRef.current !== accountKey) {
    prevAccountRef.current = accountKey;
    snapshotRef.current = { route: navState.route, kind };
  } else if (panelOpen) {
    snapshotRef.current = { route: navState.route, kind };
  }

  const open = visible && panelOpen;
  useSidePanelEffects(visible, panelOpen, navState, true, {
    panelRef: sheetRef,
    pageRef,
    backRef,
  });

  const rendered = panelOpen ? { route: navState.route, kind } : snapshotRef.current;
  const mobileTitle = panelMobileTitle(rendered.route, rendered.kind);
  const showBack = !isDirectCalendarPanel(rendered.route);

  return (
    <ModalSheet
      id="side-panel"
      open={open}
      immediate={!visible || !navState.animate}
      className={cx(styles.sidePanelDialog, rendered.kind !== 'rubric' && styles.activitySheet)}
      ariaLabel={t('Calendar details')}
      resetKey={accountKey}
      sheetRef={sheetRef}
      onDismiss={closeToCalendar}
      onEscape={navigationStore.goBack}
    >
      <div id="panel-content" class={styles.panelContent}>
        <PanelMobileBar
          backRef={backRef}
          showBack={showBack}
          title={mobileTitle}
          onBack={navigationStore.goBack}
          onClose={closeToCalendar}
        />
        {visible && (
          <div ref={pageRef} class={styles.panelMobileBody}>
            <PanelBody
              route={rendered.route}
              kind={rendered.kind}
              scrollRootRef={sheetRef}
              hideHeading
            />
          </div>
        )}
      </div>
    </ModalSheet>
  );
}

function DesktopSidePanel({
  visible,
  panelOpen,
  navState,
  kind,
  showFirstDayReturn,
}: {
  visible: boolean;
  panelOpen: boolean;
  navState: RouteState;
  kind: Screen;
  showFirstDayReturn: boolean;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (panelRef.current) {
      panelRef.current.inert = !panelOpen;
    }
  }, [panelOpen]);

  usePanelEscape(panelOpen);
  useSidePanelEffects(visible, panelOpen, navState, false, { panelRef, pageRef, backRef });

  return (
    <section
      ref={panelRef}
      id="side-panel"
      class={styles.sidePanel}
      aria-label={t('Calendar details')}
      hidden={!visible}
    >
      <div id="panel-content" class={styles.panelContent}>
        <FirstDayReturnButton visible={showFirstDayReturn} onClick={navigationStore.goBack} />
        {panelOpen && (
          <div ref={pageRef}>
            <PanelBody route={navState.route} kind={kind} scrollRootRef={panelRef} />
          </div>
        )}
      </div>
    </section>
  );
}

export function SidePanel() {
  const phase = sessionStore.phase.value;
  const profile = sessionStore.profile.value;
  const compact = sessionStore.compact.value;
  const oauthRequest = sessionStore.oauthRequest.value;
  const availableMonths = calendarStore.availableMonths.value;
  const overviewMonth = calendarStore.overviewMonth.value;
  const navState = navigationStore.navState.value;
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;

  const visible = phase === 'authenticated' && !isGuide;
  const kind = panelKind(navState.route);
  const showFirstDayReturn =
    panelOpen &&
    overviewMonth !== null &&
    qualifiesForFirstDay(profile, availableMonths.length) &&
    !isFirstDayDismissed(profile?.id);

  const routeRef = useRef(navState.route);
  routeRef.current = navState.route;
  const closeToCalendar = useCallback(() => {
    const current = routeRef.current;
    if (isDirectCalendarPanel(current)) {
      navigationStore.goBack();
      return;
    }
    navigationStore.navigate(
      {
        view: 'month',
        anchor: current.monthAnchor ?? current.anchor,
        screen: 'calendar',
      },
      { replace: true },
    );
  }, []);

  if (compact) {
    return (
      <MobileSidePanel
        visible={visible && !oauthRequest}
        panelOpen={panelOpen}
        navState={navState}
        kind={kind}
        accountKey={profile?.id ?? 'signed-out'}
        closeToCalendar={closeToCalendar}
      />
    );
  }

  return (
    <DesktopSidePanel
      visible={visible}
      panelOpen={panelOpen}
      navState={navState}
      kind={kind}
      showFirstDayReturn={showFirstDayReturn}
    />
  );
}
