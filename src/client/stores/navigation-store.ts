import { computed, effect, signal, type Signal } from '@preact/signals';
import { flushSync } from 'preact/compat';
import {
  calendarDate,
  panelKind,
  type ConnectChannel,
  type ModalScreen,
  type Route,
  type Screen,
} from '../calendar/model.js';
import { formatRouteHref, parseRoute } from '../calendar/route-url.js';
import type { CalendarStore } from './calendar-store.js';
import type { SessionStore } from './session-store.js';

export interface RouteState {
  route: Route;
  previous: Route | undefined;
  animate: boolean;
  restoreFocus: boolean;
  seq: number;
}

export interface NavigationRouter {
  go: (route: Route, options?: { replace?: boolean }) => void;
  back: (fallback: Route, skipParent?: ModalScreen) => void;
  currentUrl?: () => URL;
  reset?: () => void;
  destroy: () => void;
}

export interface NavigationTransition {
  finished: Promise<void>;
  skipTransition: () => void;
}

export interface NavigationEnvironment {
  getUrl: () => URL;
  createRouter: (
    parse: (url: URL) => Route,
    format: (route: Route) => string,
    onRoute: (route: Route) => void,
  ) => NavigationRouter;
  startViewTransition?: ((callback: () => void) => NavigationTransition) | undefined;
  prefersReducedMotion: () => boolean;
}

interface ActiveTransition {
  cancel: () => void;
}

const MIN_CALENDAR_MONTH = 1 * 12;
const MAX_CALENDAR_MONTH = 9999 * 12 + 11;
const BACK_PENDING_MS = 350;

function isMobileSheetTransition(route: Route): boolean {
  if (typeof matchMedia !== 'function') {
    return false;
  }
  if (!matchMedia('(max-width: 760px)').matches) {
    return false;
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  return route.screen !== 'connect';
}

interface DeferredPush {
  url: string;
  href: string;
  replace: boolean;
}

const URL_SYNC_DELAY_MS = 380;
const BACK_SYNC_DELAY_MS = 280;

function writeHistory(url: string, replace: boolean) {
  if (replace) {
    history.replaceState(history.state, '', url);
  } else {
    history.pushState({ ritm: true }, '', url);
  }
}

function applyDeferredOps(ops: readonly DeferredPush[]) {
  for (const op of ops) {
    writeHistory(op.url, op.replace);
  }
}

function currentLocationUrl(): string {
  return `${location.pathname}${location.search}${location.hash}` || '/';
}

function hasRitmHistoryState(): boolean {
  const state: unknown = history.state;
  return Boolean(state) && typeof state === 'object' && 'ritm' in (state as object);
}

class DeferredHistorySync {
  // Chrome Android captures a GPU Predictive-Back screenshot on pushState/back (~210 ms stall).
  // Queue mobile history mutations until after sheet transitions finish while preserving FIFO order.
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly pendingOps: DeferredPush[] = [];
  private pendingBacks = 0;
  private awaitingPopstates = 0;
  private readonly onPageHide = () => {
    this.clearTimer();
    if (this.pendingBacks > 0) {
      this.pendingBacks = 0;
      this.pendingOps.length = 0;
      writeHistory(this.getLogicalUrl(), true);
      return;
    }
    applyDeferredOps(this.pendingOps.splice(0));
  };

  constructor(
    private readonly getLogicalUrl: () => string,
    private readonly onReconcile: () => void,
  ) {
    window.addEventListener('pagehide', this.onPageHide);
  }

  private clearTimer() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private dispatchBacks(): boolean {
    if (this.pendingBacks <= 0) {
      return false;
    }
    const steps = this.pendingBacks;
    this.pendingBacks = 0;
    this.awaitingPopstates += 1;
    history.go(-steps);
    return true;
  }

  private readonly flushAll = () => {
    this.clearTimer();
    if (this.awaitingPopstates > 0 || this.dispatchBacks()) {
      return;
    }
    applyDeferredOps(this.pendingOps.splice(0));
  };

  private schedule(delayMs: number) {
    this.clearTimer();
    this.timer = setTimeout(this.flushAll, delayMs);
  }

  destroy() {
    this.reset();
    window.removeEventListener('pagehide', this.onPageHide);
  }

  reset() {
    this.clearTimer();
    this.pendingOps.length = 0;
    this.pendingBacks = 0;
    this.awaitingPopstates = 0;
  }

  currentHref(): string {
    return this.pendingOps.at(-1)?.href ?? location.href;
  }

  enqueuePush(url: string, href: string, replace: boolean) {
    if (!replace && this.pendingBacks > 0 && this.pendingOps.length === 0) {
      this.pendingBacks -= 1;
      this.pendingOps.push({ url, href, replace: true });
      this.schedule(URL_SYNC_DELAY_MS);
      return;
    }
    this.pendingOps.push({ url, href, replace });
    this.schedule(URL_SYNC_DELAY_MS);
  }

  pushImmediate(url: string, href: string, replace: boolean) {
    // Reuse a closing sheet's entry even when the next screen opens immediately.
    this.enqueuePush(url, href, replace);
    this.flushAll();
  }

  tryCancelLastPush(): boolean {
    const last = this.pendingOps.at(-1);
    if (!last || last.replace) {
      return false;
    }
    this.pendingOps.pop();
    if (this.pendingOps.length === 0 && this.pendingBacks === 0) {
      this.clearTimer();
    }
    return true;
  }

  enqueueBack(steps: number) {
    if (this.pendingOps.length > 0 && this.awaitingPopstates === 0 && this.pendingBacks === 0) {
      applyDeferredOps(this.pendingOps.splice(0));
    }
    this.pendingBacks += steps;
    this.schedule(BACK_SYNC_DELAY_MS);
  }

  flushImmediate() {
    this.clearTimer();
    if (this.pendingBacks > 0) {
      this.pendingBacks = 0;
      this.pendingOps.length = 0;
      return;
    }
    applyDeferredOps(this.pendingOps.splice(0));
  }

  handlePopstate() {
    if (this.awaitingPopstates > 0) {
      this.awaitingPopstates -= 1;
      if (this.awaitingPopstates === 0 && !this.dispatchBacks() && this.pendingOps.length > 0) {
        applyDeferredOps(this.pendingOps.splice(0));
      }
      return;
    }
    if (this.pendingBacks === 0) {
      this.clearTimer();
      this.pendingOps.length = 0;
    }
    this.onReconcile();
  }
}

function formatBrowserUrl(href: string) {
  const path = new URL(href, location.href);
  const current = new URL(location.href);
  for (const key of ['lang', 'theme', 'oauth', 'reset-sw', '__dm_bust']) {
    const value = current.searchParams.get(key);
    if (value !== null) {
      path.searchParams.set(key, value);
    }
  }
  if (!new URLSearchParams(current.hash.slice(1)).has('email')) {
    path.hash = current.hash;
  }
  return `${path.pathname}${path.search}${path.hash}`;
}

class BrowserHistoryRouter implements NavigationRouter {
  private renderedHref = location.href;
  private renderedUrl = currentLocationUrl();
  // Store only URL strings (never Route objects with event payloads) so account switches cannot leak data.
  private readonly urlStack: string[] = [this.renderedHref];
  private readonly sync: DeferredHistorySync;
  private readonly onPopstate = () => this.sync.handlePopstate();

  constructor(
    private readonly parse: (url: URL) => Route,
    private readonly format: (route: Route) => string,
    private readonly onRoute: (route: Route) => void,
  ) {
    this.sync = new DeferredHistorySync(
      () => this.renderedUrl,
      () => {
        const actual = this.parse(new URL(location.href));
        const actualHref = new URL(this.format(actual), location.href).href;
        if (actualHref === this.renderedHref) {
          return;
        }
        // Preserve the known parent when returning from a channel guide.
        if (this.urlStack.at(-2) === actualHref && this.urlStack.at(-1) === this.renderedHref) {
          this.urlStack.pop();
        } else if (this.urlStack.at(-1) !== actualHref) {
          this.urlStack.splice(0, this.urlStack.length, actualHref);
        }
        this.emitRoute(actual);
      },
    );
    window.addEventListener('popstate', this.onPopstate);
  }

  private emitRoute(route: Route) {
    this.renderedUrl = this.format(route);
    this.renderedHref = new URL(this.renderedUrl, location.href).href;
    this.onRoute(route);
  }

  destroy() {
    this.sync.destroy();
    window.removeEventListener('popstate', this.onPopstate);
  }

  currentUrl(): URL {
    return new URL(this.renderedHref);
  }

  reset() {
    this.sync.reset();
    this.renderedHref = location.href;
    this.renderedUrl = currentLocationUrl();
    this.urlStack.splice(0, this.urlStack.length, this.renderedHref);
  }

  go(route: Route, { replace = false } = {}) {
    const url = this.format(route);
    const nextHref = new URL(url, location.href).href;
    if (nextHref === this.renderedHref && nextHref === this.sync.currentHref()) {
      return;
    }
    if (replace && this.urlStack.length > 0) {
      this.urlStack[this.urlStack.length - 1] = nextHref;
    } else {
      this.urlStack.push(nextHref);
    }
    if (!isMobileSheetTransition(route) || (route.screen === 'calendar' && !route.modal)) {
      this.sync.pushImmediate(url, nextHref, replace);
      this.emitRoute(this.parse(new URL(nextHref)));
      return;
    }
    this.emitRoute(route);
    this.sync.enqueuePush(url, nextHref, replace);
  }

  back(fallback: Route, skipParent?: ModalScreen) {
    // Close may dismiss both Connections and its Settings parent. Count only
    // history entries we pushed, including mobile pushes still waiting to run.
    const parent = this.urlStack.at(-2);
    let steps = 1;
    if (skipParent && parent && this.parse(new URL(parent)).modal === skipParent) {
      this.urlStack.pop();
      if (!this.sync.tryCancelLastPush()) {
        steps += 1;
      }
    }
    const hasPrevious = this.urlStack.length > 1;
    if (hasPrevious) {
      this.urlStack.pop();
    }
    const previousHref = hasPrevious ? this.urlStack.at(-1) : undefined;
    const target = previousHref ? this.parse(new URL(previousHref, location.href)) : fallback;
    if (!hasPrevious) {
      this.urlStack.splice(
        0,
        this.urlStack.length,
        new URL(this.format(fallback), location.href).href,
      );
    }
    if (steps === 1 && this.sync.tryCancelLastPush()) {
      this.emitRoute(target);
      return;
    }
    const hasRitmState = hasPrevious && hasRitmHistoryState();
    // A guide replaces the full screen. Deferring Back like a sheet lets the
    // browser restore scroll a second time after the calendar is interactive.
    const leavingGuide = this.parse(new URL(this.renderedHref)).screen === 'connect';
    if (leavingGuide || !isMobileSheetTransition(target)) {
      this.sync.flushImmediate();
      if (hasRitmState) {
        history.go(-steps);
      } else {
        this.go(fallback, { replace: true });
      }
      return;
    }
    this.emitRoute(target);
    if (hasRitmState) {
      this.sync.enqueueBack(steps);
    } else {
      const url = this.format(target);
      this.sync.enqueuePush(url, new URL(url, location.href).href, true);
    }
  }
}

export function createHistoryRouter(
  parse: (url: URL) => Route,
  format: (route: Route) => string,
  onRoute: (route: Route) => void,
): NavigationRouter {
  return new BrowserHistoryRouter(parse, (route) => formatBrowserUrl(format(route)), onRoute);
}

const defaultEnv: NavigationEnvironment = {
  getUrl: () => new URL(location.href),
  createRouter: createHistoryRouter,
  startViewTransition(callback) {
    // Back can restore the calendar offset before the old guide snapshot.
    // Chromium can deliver the scroll event *after* capture, so also check at
    // the pre-paint frame. Release both guards before rendering the calendar.
    const top = window.scrollY;
    const keepPosition = () => {
      if (window.scrollY !== top) {
        window.scrollTo({ top, behavior: 'instant' });
      }
    };
    const frame = requestAnimationFrame(keepPosition);
    window.addEventListener('scroll', keepPosition, { once: true });
    const release = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', keepPosition);
    };
    try {
      return document.startViewTransition(() => {
        release();
        callback();
      });
    } catch (error) {
      release();
      throw error;
    }
  },
  prefersReducedMotion: () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
};

function initialRoute(env: NavigationEnvironment): Route {
  if (typeof location === 'undefined' && env === defaultEnv) {
    return { view: 'month', anchor: new Date(), screen: 'calendar' };
  }
  return parseRoute(env.getUrl(), new Map());
}

function canViewTransition(env: NavigationEnvironment, animate: boolean, from: Route, to: Route) {
  // Keep the first-day guide live on entry for immediate Back taps.
  const enterFromSheet = from.modal === 'connections' && to.screen === 'connect';
  const leavingGuide = from.screen === 'connect' && to.screen !== 'connect';
  if (!animate || !(enterFromSheet || leavingGuide) || env.prefersReducedMotion()) {
    return false;
  }
  if (env === defaultEnv) {
    return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
  }
  return typeof env.startViewTransition === 'function';
}

function calendarBaseRoute(current: Route): Route {
  return {
    view: 'month',
    anchor: current.monthAnchor ?? current.anchor,
    screen: 'calendar',
  };
}

function fallbackRoute(current: Route): Route {
  if (current.modal) {
    return calendarBaseRoute(current);
  }
  let fallback: Screen = 'calendar';
  if (current.screen === 'event') {
    fallback = 'journal';
  } else if (current.screen === 'journal' && current.view === 'week') {
    fallback = 'period';
  }
  return fallback === 'calendar' ? calendarBaseRoute(current) : { ...current, screen: fallback };
}

export class NavigationStore {
  readonly navState: Signal<RouteState>;

  readonly route = computed(() => this.navState.value.route);
  readonly isGuide = computed(
    () => this.session.isAuthenticated.value && this.navState.value.route.screen === 'connect',
  );
  readonly returningToConnections = computed(() => {
    const { route, previous } = this.navState.value;
    return route.modal === 'connections' && previous?.screen === 'connect';
  });
  readonly panelOpen = computed(
    () =>
      this.session.isAuthenticated.value &&
      !this.isGuide.value &&
      panelKind(this.navState.value.route) !== 'calendar',
  );
  readonly activeModal = computed<ModalScreen | null>(() =>
    this.session.isAuthenticated.value ? (this.navState.value.route.modal ?? null) : null,
  );

  private readonly session: SessionStore;
  private readonly calendar: CalendarStore;
  private readonly env: NavigationEnvironment;
  private router: NavigationRouter | null = null;
  private activeTransition: ActiveTransition | null = null;
  private guideReturnRoute: Route | undefined;
  private guideReturnConnections = false;
  readonly firstDayReplay = signal(false);
  readonly connectionsFromSettings = signal(false);
  readonly guideReturnMode = signal<'connections' | 'calendar'>('connections');
  private syncedVersion = 0;
  private authAccountId: string | null = null;
  private backPending = false;
  private backTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    session: SessionStore,
    calendar: CalendarStore,
    env: NavigationEnvironment = defaultEnv,
  ) {
    this.session = session;
    this.calendar = calendar;
    this.env = env;
    this.navState = signal<RouteState>({
      route: initialRoute(env),
      previous: undefined,
      animate: false,
      restoreFocus: false,
      seq: 0,
    });
  }

  private cancelTransition() {
    this.activeTransition?.cancel();
    this.activeTransition = null;
  }

  private clearBackPending() {
    this.backPending = false;
    if (this.backTimer !== null) {
      clearTimeout(this.backTimer);
      this.backTimer = null;
    }
  }

  private triggerBack(fallback: Route, skipParent?: ModalScreen) {
    if (!this.router || this.backPending) {
      return;
    }
    this.backPending = true;
    this.backTimer = setTimeout(() => {
      this.backPending = false;
      this.backTimer = null;
    }, BACK_PENDING_MS);
    this.router.back(fallback, skipParent);
  }

  private syncAuthScope() {
    const accountId = this.session.isAuthenticated.value ? this.session.accountId.value : null;
    if (accountId === this.authAccountId) {
      return;
    }
    if (this.authAccountId !== null) {
      this.navState.value = {
        route: { screen: 'calendar', view: 'month', anchor: new Date() },
        previous: undefined,
        animate: false,
        restoreFocus: false,
        seq: this.navState.peek().seq + 1,
      };
    }
    this.authAccountId = accountId;
    this.connectionsFromSettings.value = false;
    this.firstDayReplay.value = false;
    this.guideReturnRoute = undefined;
    this.guideReturnConnections = false;
    this.guideReturnMode.value = 'connections';
    this.router?.reset?.();
    this.clearBackPending();
    this.cancelTransition();
  }

  private flushReopenConnections() {
    if (this.guideReturnConnections && this.session.isAuthenticated.peek()) {
      this.guideReturnConnections = false;
      if (this.navState.peek().route.modal !== 'connections') {
        this.session.setConnectionsOpen(true);
      }
    } else {
      this.guideReturnConnections = false;
    }
  }

  private commitRoute(nextRoute: Route, options: { animate: boolean; restoreFocus: boolean }) {
    this.clearBackPending();
    const previousRoute = this.navState.peek().route;
    const fromGuide = previousRoute.screen === 'connect';
    const toGuide = nextRoute.screen === 'connect';
    if (fromGuide && !toGuide) {
      this.guideReturnRoute = undefined;
    }
    const reopenConnections = !toGuide && this.guideReturnConnections;
    this.cancelTransition();

    const applyUpdate = () => {
      const prev = this.navState.peek();
      if (nextRoute.modal === 'connections' && !fromGuide && prev.route.modal !== 'connections') {
        this.connectionsFromSettings.value = prev.route.modal === 'settings';
      } else if (toGuide && !fromGuide && prev.route.modal !== 'connections') {
        this.connectionsFromSettings.value = false;
      }
      const { event, ...context } = prev.route;
      this.navState.value = {
        route: nextRoute,
        previous:
          fromGuide && nextRoute.modal !== 'connections'
            ? undefined
            : { ...context, eventId: event?.id ?? context.eventId },
        animate: options.animate,
        restoreFocus: options.restoreFocus,
        seq: prev.seq + 1,
      };
    };

    if (!canViewTransition(this.env, options.animate, previousRoute, nextRoute)) {
      applyUpdate();
      if (reopenConnections) {
        this.flushReopenConnections();
      }
      return;
    }

    let active = true;
    const transition = this.env.startViewTransition!(() => {
      if (active) {
        flushSync(applyUpdate);
      }
    });
    const handle: ActiveTransition = {
      cancel: () => {
        active = false;
        transition.skipTransition();
      },
    };
    this.activeTransition = handle;
    void transition.finished
      .catch(() => {})
      .finally(() => {
        if (!active) {
          return;
        }
        if (this.activeTransition === handle) {
          this.activeTransition = null;
        }
        if (reopenConnections) {
          this.flushReopenConnections();
        }
      });
  }

  navigate = (nextRoute: Route, options?: { replace?: boolean }) => {
    this.clearBackPending();
    this.router?.go(nextRoute, options);
  };

  goBack = () => {
    this.triggerBack(fallbackRoute(this.navState.peek().route));
  };

  openModal = (modal: ModalScreen, options?: { replace?: boolean }) => {
    if (!this.session.isAuthenticated.peek()) {
      if (modal === 'settings') {
        this.session.setSettingsOpen(true);
      }
      return;
    }
    this.clearBackPending();
    const current = this.navState.peek().route;
    if (modal === 'settings') {
      this.session.setSettingsOpen(false);
    } else {
      this.session.setConnectionsOpen(false);
    }
    this.router?.go({ ...calendarBaseRoute(current), modal }, options);
  };

  closeModal = (modal: ModalScreen, { dismissAll = false } = {}) => {
    if (modal === 'settings') {
      this.session.setSettingsOpen(false);
    } else {
      this.session.setConnectionsOpen(false);
    }
    const current = this.navState.peek().route;
    if (current.modal !== modal) {
      return;
    }
    const base = calendarBaseRoute(current);
    if (modal === 'connections' && this.connectionsFromSettings.peek()) {
      if (dismissAll) {
        this.triggerBack(base, 'settings');
      } else {
        this.triggerBack({ ...base, modal: 'settings' });
      }
    } else {
      this.triggerBack(base);
    }
  };

  restartFirstDay = () => {
    if (!this.session.isAuthenticated.peek()) {
      return;
    }
    const current = this.navState.peek().route;
    this.session.setSettingsOpen(false);
    this.navigate(calendarBaseRoute(current), { replace: current.modal === 'settings' });
    this.firstDayReplay.value = true;
  };

  changeMonth = (step: number) => {
    const current = this.navState.peek().route;
    const anchor = current.monthAnchor ?? current.anchor;
    const totalMonths = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() + step;
    const clamped = Math.min(MAX_CALENDAR_MONTH, Math.max(MIN_CALENDAR_MONTH, totalMonths));
    const targetYear = Math.floor(clamped / 12);
    const targetMonth = clamped % 12;
    if (targetYear === anchor.getUTCFullYear() && targetMonth === anchor.getUTCMonth()) {
      return;
    }
    const next = calendarDate(targetYear, targetMonth, 1);
    this.router?.go({ view: 'month', anchor: next, screen: 'calendar' });
  };

  openConnectGuide = (
    channel: ConnectChannel = 'mcp',
    options?: { returnTo?: 'connections' | 'calendar' },
  ) => {
    const current = this.navState.peek().route;
    if (current.screen === 'connect') {
      return;
    }
    const returnTo = options?.returnTo ?? 'connections';
    this.guideReturnRoute =
      returnTo === 'connections'
        ? { ...calendarBaseRoute(current), modal: 'connections' }
        : calendarBaseRoute(current);
    this.guideReturnMode.value = returnTo;
    this.guideReturnConnections = returnTo === 'connections' && current.modal !== 'connections';
    const base = {
      view: current.view,
      anchor: current.anchor,
      ...(current.monthAnchor ? { monthAnchor: current.monthAnchor } : {}),
      screen: 'connect' as const,
    };
    const next: Route =
      channel === 'messengers'
        ? { ...base, channel }
        : channel === 'siri'
          ? { ...base, channel, platform: 'ios' }
          : { ...base, channel: 'mcp', assistant: 'chatgpt' };
    this.router?.go(next);
  };

  leaveConnectGuide = () => {
    const current = this.navState.peek().route;
    const wantsConnections = this.guideReturnMode.peek() === 'connections';
    const fallback: Route =
      this.guideReturnRoute ??
      (wantsConnections
        ? { ...calendarBaseRoute(current), modal: 'connections' }
        : calendarBaseRoute(current));
    this.guideReturnConnections = wantsConnections;
    if (this.guideReturnRoute) {
      this.triggerBack(fallback);
    } else {
      this.clearBackPending();
      this.router?.go(fallback, { replace: true });
    }
  };

  mount = (): (() => void) => {
    const instance = this.env.createRouter(
      (url) =>
        parseRoute(url, this.calendar.eventsById.peek(), {
          missingEventIds: this.calendar.missingEventIds.peek(),
        }),
      formatRouteHref,
      (nextRoute) => {
        if (this.session.isAuthenticated.peek()) {
          this.commitRoute(nextRoute, { animate: true, restoreFocus: true });
        }
      },
    );
    this.router = instance;

    const disposeSnapshot = effect(() => {
      this.syncAuthScope();
      const version = this.session.snapshotVersion.value;
      if (version === this.syncedVersion) {
        return;
      }
      this.syncedVersion = version;
      this.commitRoute(
        parseRoute(
          this.router?.currentUrl?.() ?? this.env.getUrl(),
          this.calendar.eventsById.peek(),
          {
            missingEventIds: this.calendar.missingEventIds.peek(),
          },
        ),
        { animate: false, restoreFocus: false },
      );
    });

    const disposeAuthScope = effect(() => this.syncAuthScope());

    const disposeWindowSync = effect(() => {
      const activeRoute = this.navState.value.route;
      const authenticated = this.session.isAuthenticated.value;
      const accountId = this.session.accountId.value;
      const busy = this.session.refreshing.value || this.session.signingOut.value;
      void this.calendar.overviewSnapshot.value;
      if (busy) {
        return;
      }
      this.calendar.syncRoute(activeRoute, authenticated ? accountId : null);
    });

    return () => {
      disposeAuthScope();
      disposeSnapshot();
      disposeWindowSync();
      instance.destroy();
      this.clearBackPending();
      this.cancelTransition();
      if (this.router === instance) {
        this.router = null;
      }
    };
  };
}

export function createNavigationStore(
  session: SessionStore,
  calendar: CalendarStore,
  env?: NavigationEnvironment,
): NavigationStore {
  return new NavigationStore(session, calendar, env);
}
