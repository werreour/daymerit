import type { RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore, type RouteState } from '../stores/index.js';
import { icon, iconButton } from '../ui/controls.styles.js';
import {
  bounds,
  eventWindowForRoute,
  iso,
  panelKind,
  weekStart,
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

function isRangeKnownEmpty(
  from: string,
  to: string,
  overviewMonth: string | null,
  totals: ReadonlyMap<string, number>,
): boolean {
  if (!overviewMonth || from.slice(0, 7) !== overviewMonth || to.slice(0, 7) !== overviewMonth) {
    return false;
  }
  if (from === to) {
    return !totals.has(from);
  }
  for (const date of totals.keys()) {
    if (date >= from && date <= to) {
      return false;
    }
  }
  return true;
}

function PanelBody({
  route,
  kind,
  scrollRootRef,
}: {
  route: Route;
  kind: Screen;
  scrollRootRef: RefObject<HTMLElement | null>;
}) {
  const eventWindow = calendarStore.eventWindow.value;
  const overviewMonth = calendarStore.overviewMonth.value;
  const detailError = calendarStore.detailError.value;
  const totals = calendarStore.totals.value;
  const scoringGuide = sessionStore.scoringGuide.value;
  const [start, end] = bounds(route);
  const targetWindow = eventWindowForRoute(route);
  const windowKey = targetWindow?.key ?? null;
  const windowMatches = targetWindow !== null && eventWindow.key === targetWindow.key;
  const events = windowMatches ? eventWindow.events : [];
  const eventsLoading = targetWindow !== null && (eventWindow.loading || !windowMatches);
  const eventsLoadingMore = windowMatches && eventWindow.loadingMore;
  const eventsHasMore = windowMatches && eventWindow.nextCursor !== null;
  const eventsError = windowMatches ? eventWindow.error : null;
  const knownEmpty =
    targetWindow !== null &&
    isRangeKnownEmpty(targetWindow.from, targetWindow.to, overviewMonth, totals);
  const handleLoadMore = useCallback(() => {
    void calendarStore.loadMoreEvents();
  }, []);
  const pagination = useMemo<EventPagination>(
    () => ({
      windowKey,
      knownEmpty,
      loading: eventsLoading,
      loadingMore: eventsLoadingMore,
      hasMore: eventsHasMore,
      error: eventsError,
      scrollRootRef,
      onLoadMore: handleLoadMore,
      onRetry: calendarStore.retryEvents,
    }),
    [
      windowKey,
      knownEmpty,
      eventsLoading,
      eventsLoadingMore,
      eventsHasMore,
      eventsError,
      scrollRootRef,
      handleLoadMore,
    ],
  );
  switch (kind) {
    case 'rubric':
      return <RubricPanel scoringGuide={scoringGuide} />;
    case 'journal':
      return <JournalPanel route={route} events={events} pagination={pagination} />;
    case 'event':
      return (
        <EventDetailPanel
          route={route}
          error={detailError && detailError.eventId === route.eventId ? detailError.message : null}
          onRetry={calendarStore.retryDetail}
        />
      );
    case 'stats':
      return <StatsPanel route={route} totals={totals} start={start} end={end} />;
    case 'period':
      return (
        <PeriodPanel
          route={route}
          events={events}
          totals={totals}
          start={start}
          end={end}
          pagination={pagination}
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
  const animationRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    if (!visible || navState.seq === lastSeqRef.current) {
      return;
    }
    lastSeqRef.current = navState.seq;
    const { previous, animate, restoreFocus } = navState;
    const previousKind = previous ? panelKind(previous) : 'calendar';

    if (!panelOpen) {
      animationRef.current?.cancel();
      animationRef.current = null;
      if (restoreFocus && previous && previousKind !== 'calendar') {
        restoreClosedPanelFocus(previous, previousKind);
      }
      return;
    }

    if (refs.panelRef.current) {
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
    if (!restoreFocus || !page) {
      return;
    }
    const oldEventLink = previous?.event ? findEventLink(page, previous.event.id) : null;
    const heading = page.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
    }
    const focusTarget = oldEventLink || (compact ? refs.backRef.current : heading);
    focusTarget?.focus({ preventScroll: true });
  }, [visible, panelOpen, navState, compact, refs.panelRef, refs.pageRef, refs.backRef]);
}

export function SidePanel() {
  const phase = sessionStore.phase.value;
  const compact = sessionStore.compact.value;
  const monthPickerOpen = sessionStore.monthPickerOpen.value;
  const settingsOpen = sessionStore.settingsOpen.value;
  const connectionsOpen = sessionStore.connectionsOpen.value;
  const oauthRequest = sessionStore.oauthRequest.value;
  const navState = navigationStore.navState.value;
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;
  const panelRef = useRef<HTMLElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  const visible = phase === 'authenticated' && !isGuide;
  const kind = panelKind(navState.route);

  useLayoutEffect(() => {
    if (panelRef.current) {
      panelRef.current.inert = !panelOpen;
    }
  }, [panelOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !monthPickerOpen &&
        !settingsOpen &&
        !connectionsOpen &&
        !oauthRequest &&
        panelOpen
      ) {
        navigationStore.goBack();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [monthPickerOpen, settingsOpen, connectionsOpen, oauthRequest, panelOpen]);

  useSidePanelEffects(visible, panelOpen, navState, compact, { panelRef, pageRef, backRef });

  return (
    <section
      ref={panelRef}
      id="side-panel"
      class={styles.sidePanel}
      aria-label={t('Calendar details')}
      hidden={!visible}
    >
      <div class={styles.panelTop}>
        <button
          ref={backRef}
          type="button"
          id="back"
          class={iconButton}
          aria-label={t('Back')}
          title={t('Back')}
          onClick={navigationStore.goBack}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-prev" />
          </svg>
        </button>
      </div>
      <div id="panel-content" class={styles.panelContent}>
        {panelOpen && (
          <div ref={pageRef}>
            <PanelBody route={navState.route} kind={kind} scrollRootRef={panelRef} />
          </div>
        )}
      </div>
    </section>
  );
}
