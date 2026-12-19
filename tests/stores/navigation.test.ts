import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import { type Activity } from '../../src/client/api/index.js';
import {
  createCalendarStore,
  createNavigationStore,
  createSessionStore,
  type CalendarApiDeps,
  type NavigationEnvironment,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../../src/client/stores/index.js';
import { calendarDate, iso, type Route } from '../../src/client/calendar/model.js';
import { formatRouteHref, parseRoute } from '../../src/client/calendar/route-url.js';
import { createHistoryRouter } from '../../src/client/stores/navigation-store.js';
import { matchAppPath } from '../../src/shared/app-routes.js';

import { makeProfile, makeEvent } from '../helpers/client.js';
describe('client API transport and Preact signal stores', () => {
  test('SessionStore deep-link freshness and NavigationStore date boundaries and transition cancellation', async () => {
    let currentUrl = 'https://daymerit.test/event/evt-deep';
    let overviewChanged = true;
    let snapshot = 1;
    let serverDeepEvent: Activity | null = makeEvent('evt-deep', '2026-12-05', 'user-a', 2);
    let deepEventCalls = 0;

    const env: SessionEnvironment = {
      getUrl: () => new URL(currentUrl),
      getHash: () => '',
      replaceUrl: (href) => {
        currentUrl = `https://daymerit.test${href}`;
      },
      reloadPage: () => {},
      now: () => Date.parse('2026-12-08T12:00:00Z'),
    };

    const api: SessionApiDeps & CalendarApiDeps = {
      async getProfile() {
        return makeProfile('user-a');
      },
      async updateProfile({ language, timeZone }) {
        return makeProfile('user-a', {
          ...(language ? { language } : {}),
          ...(timeZone ? { time_zone: timeZone } : {}),
        });
      },
      async getAuthOptions() {
        return { telegram: false };
      },
      async inspectEmailChallenge() {
        return { purpose: 'verify', settingPassword: false, salt: 'aa'.repeat(16), language: 'en' };
      },
      async logoutSession() {
        return { ok: true };
      },
      async getCalendarOverview({ month }) {
        if (!overviewChanged) {
          return { changed: false };
        }
        return {
          changed: true,
          data: {
            month,
            days: [{ date: '2026-12-05', points: 2, count: 1 }],
            months: ['2026-12'],
            snapshot,
          },
          etag: `"snap-${snapshot}"`,
        };
      },
      async getEventsPage() {
        return {
          changed: true,
          data: { events: [], nextCursor: null, snapshot },
          etag: `"ev-${snapshot}"`,
        };
      },
      async getEventById({ id }) {
        deepEventCalls += 1;
        return id === 'evt-deep' ? serverDeepEvent : null;
      },
      async getScoringGuide() {
        return { changed: false };
      },
    };

    const calendar = createCalendarStore(api);
    const session = createSessionStore(calendar, api, env);

    // Initial deep-link load fetches evt-deep.
    await session.refresh();
    assert.equal(deepEventCalls, 1);
    assert.equal(calendar.resolvedEvents.value.get('evt-deep')?.title, 'Activity evt-deep');

    // 304 Not Modified reuses cached deep-link event without another getEventById round-trip.
    overviewChanged = false;
    await session.refresh();
    assert.equal(deepEventCalls, 1);

    // Snapshot bump re-fetches deep-link event to pick up edits.
    overviewChanged = true;
    snapshot = 2;
    serverDeepEvent = {
      ...makeEvent('evt-deep', '2026-12-05', 'user-a', 7),
      title: 'Edited title',
    };
    await session.refresh();
    assert.equal(deepEventCalls, 2);
    assert.equal(calendar.resolvedEvents.value.get('evt-deep')?.title, 'Edited title');

    // Snapshot bump after deletion drops resolvedEvents and records missingEventIds.
    snapshot = 3;
    serverDeepEvent = null;
    await session.refresh();
    assert.equal(deepEventCalls, 3);
    assert.equal(calendar.resolvedEvents.value.has('evt-deep'), false);
    assert.equal(calendar.missingEventIds.value.has('evt-deep'), true);

    // NavigationStore: year 0001..0099 & 9999-12 boundaries, transition cancellation preserving reopenSettings, and guideReturnRoute reset.
    const navigatedRoutes: Route[] = [];
    let routeListener: ((route: Route) => void) | null = null;
    let transitionSkipped = false;
    let finishTransition!: () => void;
    let navUrl = 'https://daymerit.test/?month=2026-12';

    const navEnv: NavigationEnvironment = {
      getUrl: () => new URL(navUrl),
      createRouter: (_parse, _format, onRoute) => {
        routeListener = onRoute;
        return {
          go: (route) => {
            navigatedRoutes.push(route);
            navUrl = new URL(formatRouteHref(route), navUrl).href;
            onRoute(route);
          },
          back: (fallback) => {
            navigatedRoutes.push(fallback);
            // Simulate history back to a plain calendar entry without URL-owned modal state.
            navUrl = new URL(formatRouteHref({ ...fallback, modal: undefined }), navUrl).href;
            onRoute(fallback);
          },
          destroy: () => {
            routeListener = null;
          },
        };
      },
      startViewTransition: (cb) => {
        cb();
        const finished = new Promise<void>((resolve) => {
          finishTransition = resolve;
        });
        return {
          finished,
          skipTransition: () => {
            transitionSkipped = true;
          },
        };
      },
      prefersReducedMotion: () => false,
    };

    const nav = createNavigationStore(session, calendar, navEnv);
    const unmountNav = nav.mount();

    // Year 0050 does not coerce to 1950; 0001-01 and 9999-12 clamp cleanly without invalid navigation.
    routeListener!({ view: 'month', anchor: calendarDate(50, 2, 1), screen: 'calendar' });
    navigatedRoutes.length = 0;
    nav.changeMonth(1);
    assert.equal(navigatedRoutes.length, 1);
    assert.equal(iso(navigatedRoutes[0]!.anchor), '0050-04-01');

    routeListener!({ view: 'month', anchor: calendarDate(1, 0, 1), screen: 'calendar' });
    navigatedRoutes.length = 0;
    nav.changeMonth(-1);
    assert.equal(navigatedRoutes.length, 0);

    routeListener!({ view: 'month', anchor: calendarDate(9999, 11, 1), screen: 'calendar' });
    navigatedRoutes.length = 0;
    nav.changeMonth(1);
    assert.equal(navigatedRoutes.length, 0);

    // Interrupting leaveConnectGuide's view transition via snapshotVersion still reopens Connections and clears guideReturnRoute.
    routeListener!({ view: 'month', anchor: calendarDate(2026, 11, 1), screen: 'calendar' });
    nav.openConnectGuide();
    await Promise.resolve();
    assert.equal(nav.isGuide.value, true);

    assert.equal(transitionSkipped, false);
    nav.leaveConnectGuide();
    assert.equal(
      nav.activeModal.value,
      'connections',
      'The router already restored Connections during the transition',
    );
    // Interrupt exit transition with a snapshot sync before transition.finished resolves.
    session.snapshotVersion.value += 1;
    assert.equal(transitionSkipped, true);
    assert.equal(nav.activeModal.value === 'connections', true);
    finishTransition();
    await Promise.resolve();

    // Subsequent direct visit to connect guide uses current anchor (guideReturnRoute was cleared).
    routeListener!({ view: 'month', anchor: calendarDate(2027, 4, 1), screen: 'connect' });
    navigatedRoutes.length = 0;
    nav.leaveConnectGuide();
    assert.equal(iso(navigatedRoutes[0]!.anchor), '2027-05-01');
    finishTransition();
    await Promise.resolve();

    unmountNav();
  });

  test('syncs clean path URLs for sheets and modals with full back/forward history support', async () => {
    const mobileApi: SessionApiDeps & CalendarApiDeps = {
      async getProfile() {
        return makeProfile('mobile-user');
      },
      async updateProfile() {
        return makeProfile('mobile-user');
      },
      async getAuthOptions() {
        return { telegram: false };
      },
      async inspectEmailChallenge() {
        return { purpose: 'verify', settingPassword: false, salt: 'aa'.repeat(16), language: 'en' };
      },
      async logoutSession() {
        return { ok: true };
      },
      async getCalendarOverview({ month }) {
        return {
          changed: true,
          data: { month, days: [], months: ['2026-12'], snapshot: 1 },
          etag: '"m1"',
        };
      },
      async getEventsPage() {
        return {
          changed: true,
          data: { events: [], nextCursor: null, snapshot: 1 },
          etag: '"e1"',
        };
      },
      async getEventById() {
        return null;
      },
      async getScoringGuide() {
        return {
          changed: true,
          data: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' },
          etag: '"g1"',
        };
      },
    };
    const calendar = createCalendarStore(mobileApi);
    const session = createSessionStore(calendar, mobileApi, {
      getUrl: () => new URL('https://daymerit.test/month/2026-12'),
      getHash: () => '',
      replaceUrl: () => {},
      reloadPage: () => {},
      now: () => Date.parse('2026-12-11T12:00:00Z'),
    });
    session.compact.value = true;
    await session.refresh();

    const historyStack: string[] = ['https://daymerit.test/month/2026-12'];
    let historyIndex = 0;
    let routeListener: ((route: Route) => void) | null = null;
    let parseFn!: (url: URL) => Route;

    const navEnv: NavigationEnvironment = {
      getUrl: () => new URL(historyStack[historyIndex]!),
      createRouter: (parse, format, onRoute) => {
        parseFn = parse;
        routeListener = onRoute;
        return {
          go: (route, options) => {
            const currentHref = historyStack[historyIndex] ?? 'https://daymerit.test/';
            const nextHref = new URL(format(route), currentHref).href;
            if (nextHref === currentHref) {
              return;
            }
            if (options?.replace) {
              historyStack[historyIndex] = nextHref;
            } else {
              historyStack.splice(historyIndex + 1);
              historyStack.push(nextHref);
              historyIndex = historyStack.length - 1;
            }
            onRoute(parse(new URL(nextHref)));
          },
          back: (fallback) => {
            if (historyIndex > 0) {
              historyIndex -= 1;
              onRoute(parse(new URL(historyStack[historyIndex]!)));
            } else {
              const currentHref = historyStack[historyIndex] ?? 'https://daymerit.test/';
              const nextHref = new URL(format(fallback), currentHref).href;
              historyStack[historyIndex] = nextHref;
              onRoute(parse(new URL(nextHref)));
            }
          },
          destroy: () => {
            routeListener = null;
          },
        };
      },
      prefersReducedMotion: () => false,
    };

    const nav = createNavigationStore(session, calendar, navEnv);
    const unmount = nav.mount();

    // Opening a day pushes /day/2026-12-10 synchronously.
    nav.navigate({ view: 'month', anchor: calendarDate(2026, 11, 10), screen: 'journal' });
    assert.equal(nav.panelOpen.value, true);
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/day/2026-12-10');

    // Going back pops to calendar; browser forward re-opens /day/2026-12-10.
    nav.goBack();
    assert.equal(nav.panelOpen.value, false);
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/month/2026-12');
    historyIndex += 1;
    routeListener!(parseFn(new URL(historyStack[historyIndex]!)));
    assert.equal(nav.panelOpen.value, true);

    // Settings & Connections live on clean /settings and /connections paths with Back/Forward.
    nav.goBack();
    nav.openModal('settings');
    assert.equal(nav.activeModal.value, 'settings');
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/settings');

    nav.openModal('connections');
    assert.equal(nav.activeModal.value, 'connections');
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/connections');

    nav.openConnectGuide('siri', { returnTo: 'connections' });
    assert.equal(nav.isGuide.value, true);
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/connections/siri/ios');

    nav.leaveConnectGuide();
    assert.equal(nav.isGuide.value, false);
    assert.equal(nav.activeModal.value, 'connections');
    assert.equal(new URL(historyStack[historyIndex]!).pathname, '/connections');

    nav.closeModal('connections');
    assert.equal(nav.activeModal.value, 'settings');

    nav.closeModal('settings');
    assert.equal(nav.activeModal.value, null);

    unmount();
  });

  test('production createHistoryRouter handles direct mobile sheets, deferred back+push, pagehide, and account switches', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const stack: Array<{ href: string; state: unknown }> = [
      { href: 'https://daymerit.test/settings', state: null },
    ];
    let index = 0;

    const fakeLocation = {
      get href() {
        return stack[index]!.href;
      },
      get pathname() {
        return new URL(stack[index]!.href).pathname;
      },
      get search() {
        return new URL(stack[index]!.href).search;
      },
      get hash() {
        return new URL(stack[index]!.href).hash;
      },
    };
    const emit = (type: string) => {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener();
      }
    };
    const fakeHistory = {
      get state() {
        return stack[index]!.state;
      },
      pushState(state: unknown, _title: string, url: string) {
        stack.splice(index + 1);
        stack.push({ href: new URL(url, stack[index]!.href).href, state });
        index = stack.length - 1;
      },
      replaceState(state: unknown, _title: string, url: string) {
        stack[index] = { href: new URL(url, stack[index]!.href).href, state };
      },
      go(delta: number) {
        const nextIndex = Math.max(0, Math.min(stack.length - 1, index + delta));
        index = nextIndex;
        queueMicrotask(() => emit('popstate'));
      },
      back() {
        this.go(-1);
      },
    };
    const fakeWindow = {
      addEventListener(type: string, listener: () => void) {
        const bucket = listeners.get(type) ?? new Set<() => void>();
        bucket.add(listener);
        listeners.set(type, bucket);
      },
      removeEventListener(type: string, listener: () => void) {
        listeners.get(type)?.delete(listener);
      },
    };
    const fakeMatchMedia = (query: string) => ({ matches: query.includes('max-width: 760px') });

    const origWindow = globalThis.window;
    const origLocation = globalThis.location;
    const origHistory = globalThis.history;
    const origMatchMedia = globalThis.matchMedia;
    Object.assign(globalThis, {
      window: fakeWindow,
      location: fakeLocation,
      history: fakeHistory,
      matchMedia: fakeMatchMedia,
    });

    try {
      const emitted: Route[] = [];
      const router = createHistoryRouter(
        (url) => parseRoute(url),
        formatRouteHref,
        (route) => emitted.push(route),
      );
      const calendarFallback: Route = {
        view: 'month',
        anchor: calendarDate(2026, 11, 10),
        screen: 'calendar',
      };

      // 1. Direct load of /settings on mobile closes cleanly to fallback instead of re-emitting /settings.
      router.back(calendarFallback);
      assert.equal(emitted.at(-1)?.modal, undefined);
      assert.equal(emitted.at(-1)?.screen, 'calendar');
      vi.advanceTimersByTime(400);
      assert.equal(fakeLocation.pathname, '/');

      // 2. Open Settings -> flush -> close Settings (deferred back) -> immediately open Connections within 300ms.
      router.go({ ...calendarFallback, modal: 'settings' });
      vi.advanceTimersByTime(400);
      assert.equal(fakeLocation.pathname, '/settings');
      router.back(calendarFallback);
      router.go({ ...calendarFallback, modal: 'connections' });
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      assert.equal(emitted.at(-1)?.modal, 'connections');
      assert.equal(fakeLocation.pathname, '/connections');

      // Opening a full-screen guide during the sheet exit must not revive the sheet on Back.
      router.back(calendarFallback);
      router.go({ ...calendarFallback, screen: 'connect', channel: 'siri' });
      assert.equal(fakeLocation.pathname, '/connections/siri/ios');
      router.back(calendarFallback);
      await Promise.resolve();
      assert.equal(fakeLocation.pathname, '/');
      assert.equal(emitted.at(-1)?.modal, undefined);
      router.go({ ...calendarFallback, modal: 'connections' });
      vi.advanceTimersByTime(400);

      // 3. pagehide while deferred back is pending syncs URL and clears pendingBacks cleanly.
      router.back(calendarFallback);
      emit('pagehide');
      assert.equal(fakeLocation.pathname, '/');

      // 4. URL-only stack + reset() never retains Account A event payloads across Back or account switches.
      router.go({
        view: 'month',
        anchor: calendarDate(2026, 11, 10),
        screen: 'event',
        eventId: 'ev-secret-a',
      });
      vi.advanceTimersByTime(400);
      router.go({ ...calendarFallback, modal: 'settings' });
      vi.advanceTimersByTime(400);
      router.back(calendarFallback);
      assert.ok(!Object.hasOwn(emitted.at(-1) ?? {}, 'event'));
      router.reset?.();
      assert.equal(router.currentUrl?.().pathname, '/settings');
      router.destroy();
    } finally {
      Object.assign(globalThis, {
        window: origWindow,
        location: origLocation,
        history: origHistory,
        matchMedia: origMatchMedia,
      });
      vi.useRealTimers();
    }
  });
});
test('review, journal and statistics links round-trip as validated paths', () => {
  for (const path of [
    '/day/2024-02-29',
    '/day/2024-02-29/review',
    '/day/2024-02-29/calendar',
    '/stats/month/2024-02-29',
    '/stats/week/2024-02-29',
    '/stats/day/2024-02-29',
  ]) {
    assert.ok(matchAppPath(path));
    const route = parseRoute(new URL(path, 'https://daymerit.test'));
    assert.equal(formatRouteHref(route), path);
  }
  assert.equal(matchAppPath('/day/2023-02-29/review'), null);
  assert.equal(matchAppPath('/stats/all/2024-02-29'), null);
  assert.equal(
    parseRoute(new URL('https://daymerit.test/?screen=event&event=old')).screen,
    'calendar',
  );
});
