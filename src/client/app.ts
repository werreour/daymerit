import { createCalendarViews } from './calendar/views.js';
import { renderRubric } from './calendar/rubric-view.js';
import {
  today,
  iso,
  weekStart,
  format,
  capitalize,
  bounds,
  rangeTitle,
  panelKind,
  scoreLabels,
  type View,
  type Screen,
  type Route,
} from './calendar/model.js';
import { assistantIds, renderAssistantGuide } from './assistant/guide.js';
import { revealApp } from './boot.js';
import { attachCalendarShape } from './calendar/shape.js';
import { activitiesSchema, guideSchema, profileSchema } from './api.js';
import { setupDateSelects } from './calendar/date-selects.js';
import { getLanguage, setLanguage, t, translateStatic } from './i18n/register.js';
import { setupAppInteractions } from './ui/interactions.js';
import { showOAuthConsent } from './auth/oauth-consent.js';
import { createRouter } from './router.js';
import type { Activity } from './api.js';
import type { Guide } from '../shared/schemas.js';
import { setupSettings } from './settings/settings.js';
import { createTelegramLogin } from './auth/telegram-login.js';
import { element as getElement, createElement as element } from './ui/dom.js';

const $ = getElement;
const events: Activity[] = [];
const eventsById = new Map<string, Activity>();
const totals = new Map<string, number>();
let scoringGuide: Guide = { notes: '', rules: [] };
const { renderMonth, renderJournal, renderPeriod, renderEvent, renderStats } = createCalendarViews({
  events,
  totals,
  routeHref,
});

let authenticated = false;
const compact = window.matchMedia('(max-width: 760px)');
const router = createRouter(readRoute, routeHref, render);
let currentRoute: Route | undefined;
let guideReturnRoute: Route | undefined;
let guideReturnSettings = false;
let routeTransition: ViewTransition | undefined;
let renderVersion = 0;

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
    if (kind === 'rubric') renderRubric(content, scoringGuide);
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

function activeRoute(): Route {
  return currentRoute || readRoute(new URL(location.href));
}

window.addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('email')) void loadEvents();
});
