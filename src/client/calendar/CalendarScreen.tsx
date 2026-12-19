import { Icon } from '../ui/IconLibrary.js';
import { messengerNames } from '../settings/ConnectionList.js';
import { cx } from '@linaria/core';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ThemeToggle } from '../theme/ThemeControls.js';
import { Brand, SourceLink } from '../ui/Brand.js';
import { t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore } from '../stores/index.js';
import { PrimaryButton, icon, iconButton, wordmark } from '../ui/controls.styles.js';
import { RouteLink } from '../ui/RouteLink.js';
import {
  calendarArea,
  CalendarToolbar,
  CalendarLayout,
  CalendarShape,
  calendarWidget,
  Dates,
  Navigator,
  PickerChevron,
  plannerBookmark,
  PlannerBookmarks,
  PreviewCalendar,
  RangeLabel,
  RangePicker,
  rangeYear,
  SyncStatus,
  topbar,
  TopbarActions,
} from './CalendarScreen.styles.js';
import { exampleCalendar, ExamplePanel, type TourExample } from './FirstDayExamples.js';
import { FirstDayGuide, qualifiesForFirstDay, useFirstDayState } from './FirstDayGuide.js';
import { spotlightTarget } from './FirstDayGuide.styles.js';
import { FirstDaySpotlight } from './FirstDaySpotlight.js';
import { LanguageMenu } from './LanguageMenu.js';
import {
  bounds,
  iso,
  monthYearParts,
  panelKind,
  weekStart,
  today,
  type ConnectChannel,
  type Route,
} from './model.js';
import { MonthGrid } from './MonthGrid.js';
import { useCalendarShape } from './shape.js';

function FirstDayReplayButton({ onFinish }: { onFinish: (() => void) | undefined }) {
  const label = onFinish ? t('Close tour') : t('Replay tour');
  return (
    <button
      type="button"
      class={cx(iconButton, onFinish && spotlightTarget)}
      id="first-day-replay"
      aria-describedby={onFinish ? 'first-day-spotlight-description' : undefined}
      title={label}
      aria-label={label}
      onClick={onFinish ?? navigationStore.restartFirstDay}
    >
      <Icon name="replay" />
    </button>
  );
}

function CalendarTopbar({
  route,
  highlightConnections,
  highlightRubric,
  replayButton,
  onOpenConnections,
  onOpenSettings,
}: {
  route: Route;
  replayButton?: ComponentChildren;
  highlightConnections: boolean;
  highlightRubric: boolean;
  onOpenConnections: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <header class={topbar}>
      <RouteLink
        route={{ view: 'month', anchor: today(), screen: 'calendar' }}
        className={wordmark}
      >
        <Brand />
      </RouteLink>
      <TopbarActions>
        <SourceLink id="calendar-source-link" />
        {replayButton}
        <ThemeToggle location="calendar" />
        <LanguageMenu />
        <button
          type="button"
          class={cx(iconButton, highlightConnections && spotlightTarget)}
          id="connections-trigger"
          aria-label={t('Connections')}
          title={t('Connections')}
          onClick={onOpenConnections}
        >
          <Icon name="connections" />
        </button>
        <button
          type="button"
          class={iconButton}
          id="settings-trigger"
          aria-label={t('Settings')}
          title={t('Settings')}
          onClick={onOpenSettings}
        >
          <Icon name="settings" />
        </button>
        <RouteLink
          id="rubric-link"
          className={cx(iconButton, highlightRubric && spotlightTarget)}
          route={{ ...route, screen: 'rubric' }}
          ariaLabel={t('Scoring guide')}
          title={t('Scoring guide')}
        >
          <svg class={icon} aria-hidden="true" viewBox="0 0 24 24">
            <path d="M5 4h13v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 0v12h13M8 8h6M8 11h4" />
          </svg>
        </RouteLink>
      </TopbarActions>
    </header>
  );
}

function CalendarHead({
  monthStart,
  onOpenPicker,
  onChangeMonth,
}: {
  monthStart: Date;
  onOpenPicker: () => void;
  onChangeMonth: (step: number) => void;
}) {
  return (
    <CalendarToolbar class="calendar-head">
      <h1>
        <RangePicker
          type="button"
          id="pick-month"
          aria-label={t('Choose month and year')}
          title={t('Choose month and year')}
          aria-haspopup="dialog"
          onClick={onOpenPicker}
        >
          <RangeLabel id="calendar-month-label">
            {monthYearParts(monthStart).map((part, index) => (
              <span
                key={`${part.type}-${index}`}
                id={part.type === 'month' ? 'range' : 'range-year'}
                class={part.type === 'year' ? rangeYear : undefined}
              >
                {part.value}
              </span>
            ))}
          </RangeLabel>
          <PickerChevron class={icon} aria-hidden="true">
            <use href="#icon-down" />
          </PickerChevron>
        </RangePicker>
      </h1>
      <Navigator>
        <button
          type="button"
          class={iconButton}
          id="prev"
          aria-label={t('Previous month')}
          onClick={() => onChangeMonth(-1)}
        >
          <Icon name="prev" />
        </button>
        <button
          type="button"
          class={iconButton}
          id="next"
          aria-label={t('Next month')}
          onClick={() => onChangeMonth(1)}
        >
          <Icon name="next" />
        </button>
      </Navigator>
    </CalendarToolbar>
  );
}

function CalendarSyncBanner({ syncError }: { syncError: string | null }) {
  const saveError = sessionStore.preferenceError.value;
  const message = saveError ?? syncError;
  return (
    <SyncStatus id="sync-status" role="status" hidden={!message}>
      <span id="sync-message">{message ? t(message) : ''}</span>
      <PrimaryButton
        id={saveError ? 'dismiss-save-error' : 'retry-sync'}
        type="button"

        onClick={() => {
          if (saveError) {
            sessionStore.preferenceError.value = null;
          } else {
            void sessionStore.refresh();
          }
        }}
      >
        {t(saveError ? 'Close' : 'Try again')}
      </PrimaryButton>
    </SyncStatus>
  );
}

function CalendarCard({
  route,
  monthStart,
  monthEnd,
  monthReviewRoute,
  isMonthPeriod,
  highlightReview,
  spotlightWeekIso,
  todayIso,
  totals,
  visible,
  language,
}: {
  route: Route;
  monthStart: Date;
  monthEnd: Date;
  monthReviewRoute: Route;
  isMonthPeriod: boolean;
  highlightReview: boolean;
  spotlightWeekIso: string | null;
  todayIso: string;
  totals: ReadonlyMap<string, number>;
  visible: boolean;
  language: string;
}) {
  const widgetRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);

  useCalendarShape(widgetRef, svgRef, pathRef, visible, `${iso(monthStart)}:${language}`);

  return (
    <main class={calendarArea}>
      <section
        ref={widgetRef}
        class={calendarWidget}
        id="calendar-widget"
        aria-labelledby="calendar-month-label"
      >
        <CalendarShape ref={svgRef} class="calendar-shape" aria-hidden="true">
          <path ref={pathRef} />
        </CalendarShape>
        <PlannerBookmarks aria-label={t('Calendar sections')}>
          <RouteLink
            id="month-link"
            className={cx(plannerBookmark, 'planner-bookmark', highlightReview && spotlightTarget)}
            route={monthReviewRoute}
            ariaCurrent={isMonthPeriod ? 'page' : undefined}
          >
            {t('Month')}
          </RouteLink>
        </PlannerBookmarks>
        <CalendarHead
          monthStart={monthStart}
          onOpenPicker={() => sessionStore.setMonthPickerOpen(true)}
          onChangeMonth={navigationStore.changeMonth}
        />
        <Dates id="dates">
          <MonthGrid
            route={route}
            monthStart={monthStart}
            monthEnd={monthEnd}
            todayIso={todayIso}
            totals={totals}
            spotlightWeekIso={spotlightWeekIso}
          />
        </Dates>
      </section>
    </main>
  );
}

function FirstDaySection({
  eligible,
  firstDay,
  openChannel,
  spotlightWeekIso,
}: {
  eligible: boolean;
  firstDay: ReturnType<typeof useFirstDayState>;
  openChannel: (channel: ConnectChannel) => void;
  spotlightWeekIso: string | null;
}) {
  return (
    <>
      {eligible && !firstDay.dismissed && !firstDay.example && (
        <FirstDayGuide
          connectedMessengers={messengerNames(
            Boolean(sessionStore.profile.value?.telegram),
            Boolean(sessionStore.profile.value?.whatsapp.linked),
            Boolean(sessionStore.profile.value?.discord?.linked),
          )}
          activeHighlight={
            firstDay.activeHighlight === 'finish' ? 'connections' : firstDay.activeHighlight
          }
          onSelectHighlight={firstDay.openSpotlight}
          onOpenChannel={openChannel}
          onDismiss={firstDay.spotlightOpen ? undefined : firstDay.dismiss}
        />
      )}
      <FirstDaySpotlight
        open={firstDay.spotlightOpen}
        hasReplayButton={eligible}
        activeHighlight={firstDay.activeHighlight}
        spotlightWeekIso={spotlightWeekIso}
        onSelectHighlight={firstDay.selectHighlight}
        example={firstDay.example}
        onExample={firstDay.setExample}
        onDone={firstDay.completeTour}
        onClosed={firstDay.restorePosition}
      />
    </>
  );
}

function useFirstDayChannel(accountId: string | undefined) {
  const isGuide = navigationStore.isGuide.value;
  const origin = useRef<{ channel: ConnectChannel; top: number } | null>(null);
  useLayoutEffect(() => {
    origin.current = null;
  }, [accountId]);

  // Keep the origin across browser Forward/Back, but never reuse it for
  // guides opened from Settings or the Connections sheet.
  useLayoutEffect(() => {
    if (navigationStore.guideReturnMode.peek() !== 'calendar') {
      origin.current = null;
    }
    const saved = origin.current;
    if (!isGuide && saved && !navigationStore.activeModal.peek()) {
      const button = document.getElementById(`first-day-connect-${saved.channel}`);
      // Completing setup can remove the entire First day menu.
      if (!button) {
        return focusConnections();
      }
      window.scrollTo({ top: saved.top, behavior: 'instant' });
      button.focus({ preventScroll: true });
      // Forward may reopen the guide after the user scrolled elsewhere.
      const rememberTop = () => {
        if (!navigationStore.activeModal.peek()) {
          saved.top = window.scrollY;
        }
      };
      window.addEventListener('scroll', rememberTop);
      return () => window.removeEventListener('scroll', rememberTop);
    }
    return undefined;
  }, [accountId, isGuide]);

  return (channel: ConnectChannel) => {
    origin.current = { channel, top: window.scrollY };
    navigationStore.openConnectGuide(channel, { returnTo: 'calendar' });
  };
}

function focusConnections() {
  const trigger = document.getElementById('connections-trigger');
  window.scrollTo({ top: 0, behavior: 'instant' });
  trigger?.focus({ preventScroll: true });
  // Without a view transition the browser restores scroll after popstate.
  const frame = requestAnimationFrame(() => {
    if (trigger && document.activeElement === trigger && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  });
  return () => cancelAnimationFrame(frame);
}

function useCalendarOnboarding(visible: boolean, panelOpen: boolean) {
  const bootSettled = sessionStore.bootSettled.value;
  const profile = sessionStore.profile.value;
  const overviewMonth = calendarStore.overviewMonth.value;
  const availableMonths = calendarStore.availableMonths.value;
  const anyModalOpen =
    navigationStore.activeModal.value !== null ||
    sessionStore.monthPickerOpen.value ||
    Boolean(sessionStore.oauthRequest.value);
  const eligible = overviewMonth !== null && qualifiesForFirstDay(profile, availableMonths.length);
  const onCalendar = visible && !!profile && !panelOpen && overviewMonth !== null;
  const ready = onCalendar && bootSettled && !anyModalOpen;
  const firstDay = useFirstDayState(profile?.id, eligible, ready);
  const replay = navigationStore.firstDayReplay.value;
  useLayoutEffect(() => {
    if (ready && replay) {
      navigationStore.firstDayReplay.value = false;
      firstDay.restart();
    }
  }, [ready, replay, firstDay]);
  const openChannel = useFirstDayChannel(profile?.id);
  return { eligible, onCalendar, firstDay, openChannel };
}

function CalendarPreview({
  example,
  language,
  onReturn,
}: {
  example: TourExample;
  language: string;
  onReturn: () => void;
}) {
  const calendar = exampleCalendar(example);
  const { route, totals } = calendar;
  const monthReviewRoute: Route = { ...route, view: 'month' };
  const [monthStart, monthEnd] = bounds(monthReviewRoute);
  return (
    <>
      <PreviewCalendar inert data-preview={example}>
        <CalendarTopbar
          route={route}
          highlightConnections={false}
          highlightRubric={false}
          onOpenConnections={() => navigationStore.openModal('connections')}
          onOpenSettings={() => navigationStore.openModal('settings')}
        />
        <CalendarCard
          route={route}
          monthStart={monthStart}
          monthEnd={monthEnd}
          monthReviewRoute={monthReviewRoute}
          isMonthPeriod={example === 'month'}
          highlightReview={example === 'month'}
          spotlightWeekIso={example === 'week' ? iso(route.anchor) : null}
          todayIso={example === 'day' ? iso(route.anchor) : ''}
          totals={totals}
          visible
          language={language}
        />
      </PreviewCalendar>
      <ExamplePanel example={example} calendar={calendar} onReturn={onReturn} />
    </>
  );
}

export function CalendarScreen() {
  const language = sessionStore.language.value;
  const phase = sessionStore.phase.value;
  const syncError = sessionStore.syncError.value;
  const currentDay = sessionStore.currentDay.value;
  const totals = calendarStore.totals.value;
  const route = navigationStore.route.value;
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;

  const visible = phase === 'authenticated' && !isGuide;
  const { eligible, onCalendar, firstDay, openChannel } = useCalendarOnboarding(visible, panelOpen);
  const example = firstDay.spotlightOpen ? firstDay.example : null;
  const month: Pick<Route, 'view' | 'anchor'> = {
    view: 'month',
    anchor: route.monthAnchor ?? route.anchor,
  };
  const [monthStart, monthEnd] = bounds(month);
  const isMonthPeriod = panelKind(route) === 'period' && route.view === 'month';
  const effectiveHighlight = firstDay.spotlightOpen ? firstDay.activeHighlight : null;
  // The example opens the first week. Keep its tab close to Month on short screens.
  const spotlightWeekIso = effectiveHighlight === 'review' ? iso(weekStart(monthStart)) : null;
  const monthReviewRoute: Route = { ...month, screen: 'period' };
  return (
    <CalendarLayout id="calendar-screen" hidden={!visible}>
      {example ? (
        <CalendarPreview
          example={example}
          language={language}
          onReturn={() => firstDay.setExample(null)}
        />
      ) : (
        <>
          <CalendarTopbar
            replayButton={
              eligible && (
                <FirstDayReplayButton
                  onFinish={effectiveHighlight === 'finish' ? firstDay.completeTour : undefined}
                />
              )
            }
            route={route}
            highlightConnections={effectiveHighlight === 'connections'}
            highlightRubric={effectiveHighlight === 'rubric'}
            onOpenConnections={() => navigationStore.openModal('connections')}
            onOpenSettings={() => navigationStore.openModal('settings')}
          />
          <CalendarSyncBanner syncError={syncError} />
          <CalendarCard
            route={route}
            monthStart={monthStart}
            monthEnd={monthEnd}
            monthReviewRoute={monthReviewRoute}
            isMonthPeriod={isMonthPeriod}
            highlightReview={effectiveHighlight === 'review'}
            spotlightWeekIso={spotlightWeekIso}
            todayIso={currentDay}
            totals={totals}
            visible={visible}
            language={language}
          />
        </>
      )}
      {onCalendar && (
        <FirstDaySection
          eligible={eligible}
          firstDay={firstDay}
          openChannel={openChannel}
          spotlightWeekIso={spotlightWeekIso}
        />
      )}
    </CalendarLayout>
  );
}
