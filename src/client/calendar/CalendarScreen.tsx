import { cx } from '@linaria/core';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { SOURCE_URL } from '../../shared/config.js';
import { t } from '../i18n/register.js';
import { calendarStore, navigationStore, sessionStore } from '../stores/index.js';
import { actionButton, brandMark, icon, iconButton, wordmark } from '../ui/controls.styles.js';
import { RouteLink } from '../ui/RouteLink.js';
import * as styles from './CalendarScreen.styles.js';
import { LanguageMenu } from './LanguageMenu.js';
import { bounds, iso, monthYearParts, panelKind, today, type Route } from './model.js';
import { MonthGrid } from './MonthGrid.js';
import { useCalendarShape } from './shape.js';

function CalendarTopbar({
  route,
  onOpenConnections,
  onOpenSettings,
}: {
  route: Route;
  onOpenConnections: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <header class={styles.topbar}>
      <RouteLink
        route={{ view: 'month', anchor: today(), screen: 'calendar' }}
        className={wordmark}
      >
        <img
          class={brandMark}
          src="/favicon.svg"
          width={23}
          height={23}
          alt=""
          aria-hidden="true"
        />
        Daymerit
      </RouteLink>
      <div class={styles.topbarActions}>
        <a
          id="calendar-source-link"
          class={iconButton}
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('Source code')}
          title={t('Source code')}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-github" />
          </svg>
        </a>
        <LanguageMenu />
        <button
          type="button"
          class={iconButton}
          id="connections-trigger"
          aria-label={t('Connections')}
          title={t('Connections')}
          onClick={onOpenConnections}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-connections" />
          </svg>
        </button>
        <button
          type="button"
          class={iconButton}
          id="settings-trigger"
          aria-label={t('Settings')}
          title={t('Settings')}
          onClick={onOpenSettings}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-settings" />
          </svg>
        </button>
        <RouteLink
          id="rubric-link"
          className={iconButton}
          route={{ ...route, screen: 'rubric' }}
          ariaLabel={t('Scoring guide')}
          title={t('Scoring guide')}
        >
          <svg class={icon} aria-hidden="true" viewBox="0 0 24 24">
            <path d="M5 4h13v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 0v12h13M8 8h6M8 11h4" />
          </svg>
        </RouteLink>
      </div>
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
    <div class={cx(styles.calendarHead, 'calendar-head')}>
      <h1>
        <button
          type="button"
          class={styles.rangePicker}
          id="pick-month"
          aria-label={t('Choose month and year')}
          title={t('Choose month and year')}
          aria-haspopup="dialog"
          onClick={onOpenPicker}
        >
          <span id="calendar-month-label" class={styles.rangeLabel}>
            {monthYearParts(monthStart).map((part, index) => (
              <span
                key={`${part.type}-${index}`}
                id={part.type === 'month' ? 'range' : 'range-year'}
                class={part.type === 'year' ? styles.rangeYear : undefined}
              >
                {part.value}
              </span>
            ))}
          </span>
          <svg class={cx(icon, styles.pickerChevron)} aria-hidden="true">
            <use href="#icon-down" />
          </svg>
        </button>
      </h1>
      <div class={styles.navigator}>
        <button
          type="button"
          class={iconButton}
          id="prev"
          aria-label={t('Previous month')}
          onClick={() => onChangeMonth(-1)}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-prev" />
          </svg>
        </button>
        <button
          type="button"
          class={iconButton}
          id="next"
          aria-label={t('Next month')}
          onClick={() => onChangeMonth(1)}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-next" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export function CalendarScreen() {
  const language = sessionStore.language.value;
  const phase = sessionStore.phase.value;
  const syncError = sessionStore.syncError.value;
  const currentDay = sessionStore.currentDay.value;
  const compact = sessionStore.compact.value;
  const totals = calendarStore.totals.value;
  const route = navigationStore.route.value;
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;

  const screenRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);

  const visible = phase === 'authenticated' && !isGuide;
  const month: Pick<Route, 'view' | 'anchor'> = {
    view: 'month',
    anchor: route.monthAnchor ?? route.anchor,
  };
  const [monthStart, monthEnd] = bounds(month);
  const isMonthPeriod = panelKind(route) === 'period' && route.view === 'month';

  useCalendarShape(widgetRef, svgRef, pathRef, visible, `${iso(monthStart)}:${language}`);

  useLayoutEffect(() => {
    if (screenRef.current) {
      screenRef.current.inert = panelOpen && compact;
    }
  }, [panelOpen, compact]);

  return (
    <div ref={screenRef} id="calendar-screen" class={styles.calendarScreen} hidden={!visible}>
      <CalendarTopbar
        route={route}
        onOpenConnections={() => sessionStore.setConnectionsOpen(true)}
        onOpenSettings={() => sessionStore.setSettingsOpen(true)}
      />
      <div id="sync-status" class={styles.syncStatus} role="status" hidden={!syncError}>
        <span id="sync-message">{syncError ? t(syncError) : ''}</span>
        <button
          id="retry-sync"
          type="button"
          class={actionButton}
          onClick={() => {
            void sessionStore.refresh();
          }}
        >
          {t('Try again')}
        </button>
      </div>
      <main class={styles.calendarArea}>
        <section
          ref={widgetRef}
          class={styles.calendarWidget}
          id="calendar-widget"
          aria-labelledby="calendar-month-label"
        >
          <svg ref={svgRef} class={cx(styles.calendarShape, 'calendar-shape')} aria-hidden="true">
            <path ref={pathRef} />
          </svg>
          <nav class={styles.plannerBookmarks} aria-label={t('Calendar sections')}>
            <RouteLink
              id="month-link"
              className={cx(styles.plannerBookmark, 'planner-bookmark')}
              route={{ ...month, screen: 'period' }}
              ariaCurrent={isMonthPeriod ? 'page' : undefined}
            >
              {t('Month')}
            </RouteLink>
          </nav>
          <CalendarHead
            monthStart={monthStart}
            onOpenPicker={() => sessionStore.setMonthPickerOpen(true)}
            onChangeMonth={navigationStore.changeMonth}
          />
          <div id="dates" class={styles.dates}>
            <MonthGrid
              route={route}
              monthStart={monthStart}
              monthEnd={monthEnd}
              todayIso={currentDay}
              totals={totals}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
