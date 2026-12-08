import './account-i18n.js';
import { assistantIds, renderAssistantGuide } from './assistant-guide.js';
import { revealApp } from './boot.js';
import { attachCalendarShape } from './calendar-shape.js';
import { activitiesSchema, guideSchema, profileSchema } from './client.js';
import { setupDateSelects } from './date-selects.js';
import './guide-i18n.js';
import { getLanguage, getLocale, setLanguage, t, translateStatic } from './i18n.js';
import { setupAppInteractions } from './interactions.js';
import { markdownBlock } from './markdown.js';
import { showOAuthConsent } from './oauth-client.js';
import { createRouter } from './router.js';
import type { Activity, Guide } from './server/types.js';
import { setupSettings } from './settings.js';
import { createTelegramLogin } from './telegram-login.js';
import { element as getElement } from './ui.js';

const $ = getElement;
const oneDay = 86_400_000;
const dayTarget = 20;

const weekdayNames = () =>
  getLanguage() === 'pt'
    ? ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.']
    : Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(getLocale(), { weekday: 'short', timeZone: 'UTC' }).format(
          new Date(Date.UTC(2026, 0, 5 + i)),
        ),
      );
let weekdays = weekdayNames();
const scoreLabels = {
  day: 'Points for the day',
  week: 'Points for the week',
  month: 'Points for the month',
};
const lisbonDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Lisbon',
  dateStyle: 'short',
});
const today = new Date(lisbonDate.format(new Date()) + 'T00:00:00Z');
const iso = (date: Date) => date.toISOString().slice(0, 10);
const shift = (date: Date, days: number) => new Date(+date + days * oneDay);
const weekStart = (date: Date) => shift(date, -((date.getUTCDay() + 6) % 7));
const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString(getLocale(), { ...options, timeZone: 'UTC' });
const capitalize = (value: string) => (value[0] || '').toUpperCase() + value.slice(1);
const signed = (points: number) => (points > 0 ? '+' + points : String(points).replace('-', '−'));
const shortDate = (date: Date) => format(date, { day: 'numeric', month: 'long' });
const events: Activity[] = [];
const eventsById = new Map<string, Activity>();
const totals = new Map<string, number>();
let scoringGuide: Guide = { notes: '', rules: [] };

let authenticated = false;
const compact = window.matchMedia('(max-width: 760px)');
const router = createRouter(readRoute, routeHref, render);
let currentRoute: Route | undefined;
let guideReturnRoute: Route | undefined;
let guideReturnSettings = false;
let routeTransition: ViewTransition | undefined;
let renderVersion = 0;

function calendarDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date;
}

function readRoute(url: URL): Route {
  const query = url.searchParams;
  const period = query.get('view');
  const view: View = period && Object.hasOwn(scoreLabels, period) ? (period as View) : 'month';
  const date = query.get('date');
  const candidate = new Date(date ?? '');
  let anchor =
    /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') &&
    Number.isFinite(+candidate) &&
    candidate.getUTCFullYear() > 0 &&
    iso(candidate) === date
      ? candidate
      : today;
  const month = query.get('month');
  const monthAnchor =
    /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') && !month?.startsWith('0000')
      ? new Date(month + '-01T00:00:00Z')
      : undefined;
  const screen = query.get('screen');
  if (screen === 'connect')
    return {
      view,
      anchor,
      monthAnchor,
      screen,
      assistant: assistantIds.includes(query.get('agent') || '')
        ? query.get('agent') || 'chatgpt'
        : 'chatgpt',
    };
  if (screen === 'event') {
    const event = eventsById.get(query.get('event') || '');
    if (event) {
      anchor = new Date(event.date);
      return { view, anchor, monthAnchor, screen, event };
    }
  }
  return {
    view,
    anchor,
    monthAnchor,
    screen: ['journal', 'stats', 'period', 'rubric'].includes(screen || '')
      ? (screen as Screen)
      : 'calendar',
  };
}

function routeHref({ view, anchor, monthAnchor, screen, event, assistant }: Route) {
  const query = new URLSearchParams();
  if (view !== 'month') query.set('view', view);
  if (+anchor !== +today || view !== 'month' || screen !== 'calendar')
    query.set('date', iso(anchor));
  if (screen !== 'calendar') query.set('screen', screen);
  if (monthAnchor) query.set('month', iso(monthAnchor).slice(0, 7));
  if (screen === 'connect') query.set('agent', assistant || 'chatgpt');
  if (screen === 'event') query.set('event', event?.id || '');
  return location.pathname + (query.size ? '?' + query.toString() : '');
}

function bounds({ view, anchor }: Pick<Route, 'view' | 'anchor'>): [Date, Date] {
  if (view === 'day') return [anchor, anchor];
  if (view === 'week') {
    const start = weekStart(anchor);
    return [start, shift(start, 6)];
  }
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  return [calendarDate(year, month, 1), calendarDate(year, month + 1, 0)];
}

function rangeTitle(view: View, start: Date, end: Date) {
  if (view === 'month') return capitalize(format(start, { month: 'long' }));
  if (view === 'day') return shortDate(start);
  return new Intl.DateTimeFormat(getLocale(), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatRange(start, end);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function destination(route: Route, changes: Partial<Route>, className: string, text = '') {
  const link = element('a', className, text);
  link.href = routeHref({ ...route, ...changes });
  link.dataset.route = '';
  return link;
}

function dateLink(date: Date, route: Route) {
  const key = iso(date);
  const total = totals.get(key);
  const selected = key === iso(route.anchor);
  const link = destination(route, { anchor: date, screen: 'journal' }, 'date');
  link.dataset.date = key;
  link.setAttribute(
    'aria-label',
    shortDate(date) +
      (total === undefined ? ', ' + t('no entries') : ', ' + t('points') + ' ' + signed(total)),
  );
  if (key === iso(today)) link.setAttribute('aria-current', 'date');
  if (selected) link.classList.add('selected');
  link.append(element('span', 'date-num', String(date.getUTCDate())));
  if (total !== undefined) {
    link.append(element('span', 'date-points' + (total < 0 ? ' negative' : ''), signed(total)));
  }
  return link;
}

function weekNumber(monday: Date) {
  const thursday = shift(monday, 3);
  const firstDay = calendarDate(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((+thursday - +firstDay) / (7 * oneDay)) + 1;
}

function weekdayHeadings() {
  const headings = element('div', 'date-grid weekdays');
  for (const name of weekdays) headings.append(element('span', 'weekday', name));
  return headings;
}

function renderMonth(route: Route, start: Date, end: Date) {
  const grid = element('div', 'month-grid');
  grid.append(weekdayHeadings());
  for (let monday = weekStart(start); monday <= end; monday = shift(monday, 7)) {
    const row = element('div', 'week-row');
    const anchor =
      monday <= route.anchor && route.anchor <= shift(monday, 6)
        ? route.anchor
        : monday < start
          ? start
          : monday;
    const label = t('Week') + ' ' + rangeTitle('week', monday, shift(monday, 6));
    const bookmark = destination(
      route,
      { view: 'week', anchor, monthAnchor: start, screen: 'period' },
      'week-bookmark',
      String(weekNumber(monday)),
    );
    bookmark.dataset.week = iso(monday);
    bookmark.setAttribute('aria-label', label);
    bookmark.title = label;
    if (route.view === 'week' && +monday === +weekStart(route.anchor))
      bookmark.setAttribute('aria-current', 'true');
    const days = element('div', 'date-grid week-days');
    for (let offset = 0; offset < 7; offset++) {
      const date = shift(monday, offset);
      days.append(
        date < start || date > end ? element('span', 'empty-date') : dateLink(date, route),
      );
    }
    row.append(bookmark, days);
    grid.append(row);
  }
  return grid;
}

function appendEvents(route: Route, content: HTMLElement, list: Activity[]) {
  if (!list.length) {
    content.append(element('p', 'panel-note', t('No entries yet.')));
    return;
  }
  let date: string | undefined;
  let rows: HTMLUListElement | undefined;
  for (const event of list) {
    if (event.date !== date) {
      date = event.date;
      if (panelKind(route) !== 'journal')
        content.append(element('h4', 'event-date', shortDate(new Date(date))));
      rows = element('ul', 'event-list');
      content.append(rows);
    }
    const row = element('li', '');
    const link = destination(
      route,
      { anchor: new Date(event.date), screen: 'event', event },
      'event-row',
    );
    link.dataset.event = event.id;
    link.append(
      element('time', 'event-time', event.time),
      element('span', 'event-title', event.title),
      element('span', 'event-points' + (event.points < 0 ? ' negative' : ''), signed(event.points)),
    );
    row.append(link);
    rows?.append(row);
  }
}

function renderJournal(route: Route, content: HTMLElement) {
  const date = iso(route.anchor);
  content.append(element('p', 'panel-eyebrow', shortDate(route.anchor)));
  content.append(element('h2', 'panel-title', t('Activity log')));
  appendEvents(
    route,
    content,
    events.filter((event) => event.date === date),
  );
}

function renderWeekChart(route: Route, start: Date) {
  const dates = weekdays.map((_, offset) => shift(start, offset));
  const values = dates.map((date: Date) => totals.get(iso(date)));
  const minimum = Math.min(0, ...values.map((value) => value ?? 0));
  const maximum = Math.max(dayTarget * 1.15, ...values.map((value) => value ?? 0));
  const position = (value: number) => ((value - minimum) / (maximum - minimum)) * 100;
  const zero = position(0);
  const chart = element('div', 'week-chart');
  chart.setAttribute('role', 'group');
  chart.setAttribute('aria-label', t('Daily points, daily target 20'));
  chart.style.setProperty('--target-line', position(dayTarget) + '%');
  chart.style.setProperty('--zero-line', zero + '%');
  for (const [offset, date] of dates.entries()) {
    const value = values[offset];
    const link = destination(route, { anchor: date, screen: 'journal' }, 'chart-day');
    link.setAttribute(
      'aria-label',
      shortDate(date) +
        (value === undefined ? ', ' + t('no entries') : ', ' + t('points') + ' ' + signed(value)),
    );
    const plot = element('span', 'chart-plot');
    if (value !== undefined) {
      const bar = element('span', 'chart-bar' + (value < 0 ? ' negative' : ''));
      bar.style.bottom = Math.min(zero, position(value)) + '%';
      bar.style.height = Math.abs(position(value) - zero) + '%';
      plot.append(bar);
    }
    link.append(
      plot,
      element('span', 'chart-weekday', weekdays[offset]),
      element('span', 'chart-value', value === undefined ? '—' : signed(value)),
    );
    chart.append(link);
  }
  const figure = element('figure', 'week-figure');
  figure.append(chart, element('figcaption', 'chart-caption', t('Daily target · 20')));
  return figure;
}

function renderPeriod(route: Route, content: HTMLElement, start: Date, end: Date) {
  renderStats(route, content, start, end, route.view === 'week' ? 'Week' : 'Month');
  if (route.view === 'week') content.append(renderWeekChart(route, start));
  content.append(element('h3', 'period-events-title', t('Activities')));
  const lower = iso(start);
  const upper = iso(end);
  appendEvents(
    route,
    content,
    events.filter(({ date }) => date >= lower && date <= upper),
  );
}

function renderEvent(route: Route, content: HTMLElement) {
  const { event } = route;
  if (!event) return;
  content.append(
    element('p', 'panel-eyebrow', shortDate(route.anchor) + ' · ' + event.time),
    element('h2', 'panel-title', event.title),
    element(
      'span',
      'event-points detail-points' + (event.points < 0 ? ' negative' : ''),
      signed(event.points),
    ),
  );
  for (const [label, value] of [
    ['Context', event.context],
    ['Description', event.description],
  ] as const) {
    if (!value) continue;
    const field = element('section', 'event-field');
    field.append(element('h3', '', t(label)), element('p', '', value));
    content.append(field);
  }
}

function renderStats(
  route: Route,
  content: HTMLElement,
  start: Date,
  end: Date,
  title = 'Statistics',
) {
  const lower = iso(start);
  const upper = iso(end);
  let total = 0;
  for (const [date, points] of totals) {
    if (date >= lower && date <= upper) total += points;
  }
  const target = ((+end - +start) / oneDay + 1) * dayTarget;
  const score = element('p', 'score', String(total).replace('-', '−'));
  score.append(element('span', '', ' / ' + target));
  content.append(
    element(
      'p',
      'panel-eyebrow',
      rangeTitle(route.view, start, end) +
        (route.view === 'month' ? ' ' + start.getUTCFullYear() : ''),
    ),
    element('h2', 'panel-title', t(title)),
    score,
    element('p', 'panel-note', t(scoreLabels[route.view])),
  );
}

function panelKind(route: Route | undefined) {
  if (!route) return 'calendar';
  return route.screen === 'calendar' && route.view === 'week' ? 'period' : route.screen;
}

function renderRubric(content: HTMLElement) {
  content.append(
    element('p', 'panel-eyebrow', t('Scoring guide')),
    element('h2', 'panel-title', t('How points work')),
  );
  if (scoringGuide.notes) content.append(markdownBlock(scoringGuide.notes, 'rubric-notes'));
  if (!scoringGuide.rules.length)
    content.append(
      element(
        'p',
        'panel-note',
        t('No rules yet. Tell the bot how you want to score an activity.'),
      ),
    );
  for (const rule of scoringGuide.rules) {
    const item = element('section', 'rubric-rule');
    const heading = element('div', 'rubric-rule-heading');
    const min = typeof rule.points === 'object' ? rule.points.min : rule.points;
    const max = typeof rule.points === 'object' ? rule.points.max : rule.points;
    const tone = min >= 0 && max > 0 ? 'positive' : max <= 0 && min < 0 ? 'negative' : 'neutral';
    const score = element('span', 'rubric-score ' + tone);
    const value = (points: number) =>
      element(
        'span',
        'rubric-score-value ' + (points < 0 ? 'negative' : points > 0 ? 'positive' : 'neutral'),
        signed(points),
      );
    score.append(value(min));
    if (typeof rule.points === 'object') {
      score.classList.add('rubric-score-range');
      score.append(element('span', 'rubric-score-separator', t('to')), value(max));
    }
    score.setAttribute(
      'aria-label',
      (typeof rule.points === 'object'
        ? signed(min) + ' ' + t('to') + ' ' + signed(max)
        : signed(min)) +
        ' ' +
        t('points'),
    );
    heading.append(element('h3', '', rule.title), score);
    item.append(
      heading,
      element('p', 'rubric-unit', t('Per {unit}', { unit: rule.unit })),
      markdownBlock(rule.criteria),
    );
    content.append(item);
  }
}

function updatePanelAccessibility() {
  const open = panelKind(currentRoute) !== 'calendar';
  $('calendar-screen').inert = open && compact.matches;
  $('side-panel').inert = !open;
}

function render(route: Route) {
  if (!authenticated) return;
  const fromGuide = currentRoute?.screen === 'connect',
    toGuide = route.screen === 'connect';
  const screenChanged = currentRoute && fromGuide !== toGuide;
  const reopen = fromGuide && !toGuide && guideReturnSettings;
  if (reopen) guideReturnSettings = false;
  const version = ++renderVersion;
  routeTransition?.skipTransition();
  const commit = () => {
    if (version === renderVersion) renderContent(route);
  };
  if (
    screenChanged &&
    document.startViewTransition &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    document.documentElement.classList.add('route-transition');
    const transition = document.startViewTransition(commit);
    routeTransition = transition;
    transition.finished
      .catch(() => {})
      .finally(() => {
        if (version !== renderVersion) return;
        routeTransition = undefined;
        document.documentElement.classList.remove('route-transition');
        if (reopen) void settings.open();
      });
  } else {
    document.documentElement.classList.remove('route-transition');
    commit();
    if (reopen) void settings.open();
  }
}
function syncMainScreen(route: Route) {
  const guide = route.screen === 'connect';
  $('calendar-screen').hidden = guide;
  $('side-panel').hidden = guide;
  $('assistant-screen').hidden = !guide;
  document.body.classList.toggle('assistant-active', guide);
}
function renderContent(route: Route) {
  syncMainScreen(route);
  const wasGuide = currentRoute?.screen === 'connect';
  if (route.screen === 'connect') {
    currentRoute = route;
    document.body.classList.remove('panel-open');
    renderAssistantGuide($('assistant-screen'), {
      selected: route.assistant,
      onSelect: (assistant) => {
        router.go({ ...route, assistant }, { replace: true });
      },
      onBack: () => {
        const fallback: Route = guideReturnRoute || {
          view: 'month',
          anchor: route.monthAnchor || route.anchor,
          screen: 'calendar',
        };
        guideReturnSettings = true;
        if (guideReturnRoute) router.back(fallback);
        else router.go(fallback, { replace: true });
      },
    });
    if (!wasGuide) $('assistant-screen').querySelector('h1')?.focus({ preventScroll: true });
    return;
  }
  if (wasGuide) currentRoute = undefined;

  const previous = currentRoute;
  const sameCalendar =
    previous &&
    route.view === previous.view &&
    +route.anchor === +previous.anchor &&
    +(route.monthAnchor ?? route.anchor) === +(previous.monthAnchor ?? previous.anchor);
  const [start, end] = bounds(route);
  currentRoute = route;
  const kind = panelKind(route);
  const previousKind = previous ? panelKind(previous) : 'calendar';
  const open = kind !== 'calendar';
  document.body.classList.toggle('panel-open', open);
  updatePanelAccessibility();
  if (!sameCalendar) {
    const month: Pick<Route, 'view' | 'anchor'> = {
      view: 'month',
      anchor: route.monthAnchor ?? route.anchor,
    };
    const [monthStart, monthEnd] = bounds(month);
    $('range').textContent = rangeTitle('month', monthStart, monthEnd);
    $('range-year').textContent = String(monthStart.getUTCFullYear());
    $('prev').disabled = false;
    $('next').disabled = false;
    $('month-link').href = routeHref({ ...month, screen: 'period' });
    $('rubric-link').href = routeHref({ ...route, screen: 'rubric' });

    $('dates').replaceChildren(renderMonth(route, monthStart, monthEnd));
  }
  if (kind === 'period' && route.view === 'month')
    $('month-link').setAttribute('aria-current', 'page');
  else $('month-link').removeAttribute('aria-current');

  if (open) {
    const content = element('div', 'panel-page');
    if (kind === 'rubric') renderRubric(content);
    if (kind === 'journal') renderJournal(route, content);
    if (kind === 'event') renderEvent(route, content);
    if (kind === 'stats') renderStats(route, content, start, end);
    if (kind === 'period') renderPeriod(route, content, start, end);
    $('panel-content').replaceChildren(content);
    if (previousKind !== 'calendar' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      content.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    $('side-panel').scrollTop = 0;
    const oldEventLink =
      previous?.event &&
      content.querySelector<HTMLElement>('[data-event="' + previous.event.id + '"]');
    const heading = content.querySelector('h2');
    if (!heading) return;
    heading.tabIndex = -1;
    (oldEventLink || (compact.matches ? $('back') : heading)).focus({ preventScroll: true });
  } else if (previousKind !== 'calendar') {
    let focusTarget;
    if (previousKind === 'rubric') focusTarget = $('rubric-link');
    else if (previousKind === 'stats') focusTarget = $('month-link');
    else if (previousKind === 'period')
      focusTarget =
        previous!.view === 'week'
          ? $('dates').querySelector<HTMLElement>(
              '[data-week="' + iso(weekStart(previous!.anchor)) + '"]',
            )
          : $('month-link');
    else
      focusTarget = $('dates').querySelector<HTMLElement>(
        '[data-date="' + iso(previous!.anchor) + '"]',
      );
    (focusTarget ?? $('pick-month')).focus({ preventScroll: true });
  }
}

function availableMonths() {
  return [...new Set(events.map(({ date }) => date.slice(0, 7)))].sort();
}

function changePeriod(step: number) {
  const anchor = activeRoute().monthAnchor ?? activeRoute().anchor;
  const next = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + step, 1));
  router.go({ view: 'month', anchor: next, screen: 'calendar' });
}

document.addEventListener('click', (event) => {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a[data-route]')
      : null;
  if (
    !link ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  event.preventDefault();
  const route = readRoute(new URL(link.href));
  router.go(route);
});

$('prev').addEventListener('click', () => changePeriod(-1));
$('next').addEventListener('click', () => changePeriod(1));

function goBack() {
  const { view, screen, anchor } = activeRoute();
  const fallback =
    screen === 'event'
      ? 'journal'
      : screen === 'journal' && view === 'week'
        ? 'period'
        : 'calendar';
  router.back(
    fallback === 'calendar'
      ? { view: 'month', anchor: activeRoute().monthAnchor ?? anchor, screen: fallback }
      : { ...activeRoute(), screen: fallback },
  );
}

$('back').addEventListener('click', goBack);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('month-picker').open && panelKind(currentRoute) !== 'calendar')
    goBack();
});
compact.addEventListener('change', updatePanelAccessibility);

const dateSelects = setupDateSelects();
$('pick-month').addEventListener('click', () => {
  const anchor = activeRoute().monthAnchor ?? activeRoute().anchor;
  const options = availableMonths()
    .reverse()
    .map((value) => ({
      value,
      label: capitalize(
        format(new Date(value + '-01T00:00:00Z'), { month: 'long', year: 'numeric' }),
      ),
    }));
  dateSelects.sync(options, iso(anchor).slice(0, 7));
  $('month-picker').showModal();
});
$('month-form').addEventListener('submit', (event) => {
  if (event.submitter instanceof HTMLButtonElement && event.submitter.value === 'cancel') return;
  event.preventDefault();
  if (!$('month-input').value) return;
  const anchor = new Date($('month-input').value + '-01T00:00:00Z');
  $('month-picker').close();
  router.go({ view: 'month', anchor, screen: 'calendar' });
});

setupAppInteractions();
translateStatic();
const settings = setupSettings();
document.addEventListener('ritm-open-connect', () => {
  guideReturnRoute = currentRoute;
  guideReturnSettings = true;
  router.go({ ...activeRoute(), screen: 'connect', assistant: 'chatgpt' });
});
document.addEventListener('ritm-language', () => {
  weekdays = weekdayNames();
  if (currentRoute) {
    const route = currentRoute;
    currentRoute = undefined;
    render(route);
  }
});
const telegramLogin = createTelegramLogin(() => {
  void loadEvents();
});
let shapeAttached = false;
let loading = false;
let eventsTag: string | null = null,
  guideTag: string | null = null;
let lastRefresh = 0;
async function loadEvents() {
  if (loading) return;
  loading = true;
  try {
    if (new URLSearchParams(location.hash.slice(1)).has('email')) {
      authenticated = false;
      $('connection-state').hidden = false;
      $('calendar-screen').hidden = true;
      $('side-panel').hidden = true;
      $('assistant-screen').hidden = true;
      await telegramLogin.start();
      return;
    }
    const response = await fetch('/api/events', {
      cache: 'no-store',
      headers: eventsTag ? { 'If-None-Match': eventsTag } : {},
    });
    if (!response.ok && response.status !== 304) {
      $('connection-state').hidden = false;
      if (response.status === 401 || response.status === 403) {
        authenticated = false;
        $('calendar-screen').hidden = true;
        $('assistant-screen').hidden = true;
        $('side-panel').hidden = true;
        document.body.classList.remove('assistant-active', 'panel-open');
        await telegramLogin.start();
      } else {
        $('connection-message').textContent = t('Could not load activities.');
        $('retry-connection').hidden = false;
      }
      return;
    }
    const profileResponse = await fetch('/api/profile', { cache: 'no-store' });
    if (!profileResponse.ok) throw new Error('Profile unavailable');
    const profile = profileSchema.parse(await profileResponse.json());
    settings.setProfile(profile);
    await showOAuthConsent(profile);
    const preview = new URL(location.href).searchParams.get('lang');
    if (preview || profile.language !== getLanguage()) setLanguage(preview || profile.language);
    const guideResponse = await fetch('/api/rubric', {
      cache: 'no-store',
      headers: guideTag ? { 'If-None-Match': guideTag } : {},
    });
    if (!guideResponse.ok && guideResponse.status !== 304)
      throw new Error('Could not load scoring guide');
    if (guideResponse.status !== 304) {
      scoringGuide = guideSchema.parse(await guideResponse.json());
      guideTag = guideResponse.headers.get('ETag');
    }
    if (response.status !== 304) {
      const data = activitiesSchema.parse(await response.json());
      const loaded = [...data.events];
      let next = data.nextCursor;
      while (next !== null && next !== undefined) {
        const page = await fetch('/api/events?cursor=' + next + '&snapshot=' + data.snapshot, {
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        });
        if (!page.ok) throw Error('Calendar changed. Refresh and try again.');
        const parsed = activitiesSchema.parse(await page.json());
        loaded.push(...parsed.events);
        next = parsed.nextCursor;
      }
      events.splice(0, events.length, ...loaded);
      eventsTag = response.headers.get('ETag');
    }
    lastRefresh = Date.now();
    const unchanged = response.status === 304 && guideResponse.status === 304;
    eventsById.clear();
    totals.clear();
    for (const event of events) {
      eventsById.set(event.id, event);
      totals.set(event.date, (totals.get(event.date) ?? 0) + event.points);
    }
    authenticated = true;
    telegramLogin.stop();
    $('connection-state').hidden = true;
    syncMainScreen(readRoute(new URL(location.href)));
    if (unchanged && currentRoute) return;
    const firstLoad = !currentRoute;
    currentRoute = undefined;
    if (
      firstLoad &&
      !new URL(location.href).searchParams.has('date') &&
      events.length &&
      !availableMonths().includes(iso(today).slice(0, 7))
    ) {
      const anchor = new Date(availableMonths().at(-1) + '-01T00:00:00Z');
      router.go({ view: 'month', anchor, screen: 'calendar' }, { replace: true });
    }
    router.start();
    if (!shapeAttached) {
      attachCalendarShape($('calendar-widget'));
      shapeAttached = true;
    }
  } catch {
    $('connection-state').hidden = false;
    $('connection-message').textContent = t('Could not connect to the server.');
    $('retry-connection').hidden = false;
  } finally {
    loading = false;
    await revealApp();
  }
}
$('calendar-screen').hidden = true;
$('connection-state').hidden = false;
$('connection-message').textContent = t('Loading your calendar…');
$('retry-connection').addEventListener('click', loadEvents);
const refreshOnReturn = () => {
  if (document.visibilityState === 'visible' && Date.now() - lastRefresh > 1000) void loadEvents();
};
window.addEventListener('focus', refreshOnReturn);
document.addEventListener('visibilitychange', () => {
  refreshOnReturn();
});
void loadEvents();

type View = 'day' | 'week' | 'month';
type Screen = 'calendar' | 'journal' | 'stats' | 'period' | 'rubric' | 'event' | 'connect';
interface Route {
  view: View;
  anchor: Date;
  monthAnchor?: Date | undefined;
  screen: Screen;
  event?: Activity | undefined;
  assistant?: string | undefined;
}
function activeRoute(): Route {
  return currentRoute || readRoute(new URL(location.href));
}

window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('email')) void loadEvents();
});
