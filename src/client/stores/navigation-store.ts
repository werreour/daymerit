import { computed, effect, signal, type Signal } from '@preact/signals';
import { flushSync } from 'preact/compat';
import {
  calendarDate,
  panelKind,
  type ConnectChannel,
  type Route,
  type Screen,
} from '../calendar/model.js';
import { formatRouteHref, parseRoute } from '../calendar/route-url.js';
import { createRouter } from '../router.js';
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
  back: (fallback: Route) => void;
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

const defaultEnv: NavigationEnvironment = {
  getUrl: () => new URL(location.href),
  createRouter: (parse, format, onRoute) => createRouter(parse, format, onRoute),
  startViewTransition: (callback) => document.startViewTransition(callback),
  prefersReducedMotion: () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
};

function initialRoute(env: NavigationEnvironment): Route {
  if (typeof location === 'undefined' && env === defaultEnv) {
    return { view: 'month', anchor: new Date(), screen: 'calendar' };
  }
  return parseRoute(env.getUrl(), new Map());
}

function canViewTransition(
  env: NavigationEnvironment,
  animate: boolean,
  fromGuide: boolean,
  toGuide: boolean,
) {
  if (!animate || fromGuide === toGuide || env.prefersReducedMotion()) {
    return false;
  }
  if (env === defaultEnv) {
    return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
  }
  return typeof env.startViewTransition === 'function';
}

function fallbackRoute(current: Route): Route {
  let fallback: Screen = 'calendar';
  if (current.screen === 'event') {
    fallback = 'journal';
  } else if (current.screen === 'journal' && current.view === 'week') {
    fallback = 'period';
  }
  return fallback === 'calendar'
    ? { view: 'month', anchor: current.monthAnchor ?? current.anchor, screen: fallback }
    : { ...current, screen: fallback };
}

export class NavigationStore {
  readonly navState: Signal<RouteState>;

  readonly route = computed(() => this.navState.value.route);
  readonly isGuide = computed(
    () => this.session.isAuthenticated.value && this.navState.value.route.screen === 'connect',
  );
  readonly panelOpen = computed(
    () =>
      this.session.isAuthenticated.value &&
      !this.isGuide.value &&
      panelKind(this.navState.value.route) !== 'calendar',
  );

  private readonly session: SessionStore;
  private readonly calendar: CalendarStore;
  private readonly env: NavigationEnvironment;
  private router: NavigationRouter | null = null;
  private activeTransition: ActiveTransition | null = null;
  private guideReturnRoute: Route | undefined;
  private guideReturnConnections = false;
  readonly guideReturnMode = signal<'connections' | 'calendar'>('connections');
  private syncedVersion = 0;
  private authAccountId: string | null = null;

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

  private syncAuthScope() {
    const accountId = this.session.isAuthenticated.value ? this.session.accountId.value : null;
    if (accountId === this.authAccountId) {
      return;
    }
    this.authAccountId = accountId;
    this.guideReturnRoute = undefined;
    this.guideReturnConnections = false;
    this.guideReturnMode.value = 'connections';
    this.cancelTransition();
  }

  private flushReopenConnections() {
    if (this.guideReturnConnections && this.session.isAuthenticated.peek()) {
      this.guideReturnConnections = false;
      this.session.setConnectionsOpen(true);
    } else {
      this.guideReturnConnections = false;
    }
  }

  private commitRoute(nextRoute: Route, options: { animate: boolean; restoreFocus: boolean }) {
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
      this.navState.value = {
        route: nextRoute,
        previous: prev.route.screen === 'connect' ? undefined : prev.route,
        animate: options.animate,
        restoreFocus: options.restoreFocus,
        seq: prev.seq + 1,
      };
    };

    if (!canViewTransition(this.env, options.animate, fromGuide, toGuide)) {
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
    this.router?.go(nextRoute, options);
  };

  goBack = () => {
    this.router?.back(fallbackRoute(this.navState.peek().route));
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
    this.guideReturnRoute = current;
    this.guideReturnMode.value = returnTo;
    this.guideReturnConnections = returnTo === 'connections';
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
    const fallback: Route = this.guideReturnRoute || {
      view: 'month',
      anchor: current.monthAnchor || current.anchor,
      screen: 'calendar',
    };
    this.guideReturnConnections = this.guideReturnMode.peek() === 'connections';
    if (this.guideReturnRoute) {
      this.router?.back(fallback);
    } else {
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
        parseRoute(this.env.getUrl(), this.calendar.eventsById.peek(), {
          missingEventIds: this.calendar.missingEventIds.peek(),
        }),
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
