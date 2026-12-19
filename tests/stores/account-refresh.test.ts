import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import { ApiError } from '../../src/client/api/index.js';
import {
  createCalendarStore,
  createNavigationStore,
  createSessionStore,
  type CalendarApiDeps,
  type NavigationEnvironment,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../../src/client/stores/index.js';
import { type Route } from '../../src/client/calendar/model.js';
import { formatRouteHref } from '../../src/client/calendar/route-url.js';
import { encodeEventCursor } from '../../src/shared/calendar-api.js';

import { makeProfile, makeEvent, deferred } from '../helpers/client.js';
describe('client API transport and Preact signal stores', () => {
  test('guards signed-out focus state, refresh/loadMore races, privacy resets, and transient detail retries', async () => {
    // B4: staying signed out on passive refresh preserves authSessionKey and settingsOpen (language dialog).
    let currentHash = '';
    let signedOutAuthMode: 'signed_out' | 'user-a' | 'switching-fail' = 'signed_out';
    let telegramAvailable = true;
    let nowMs = Date.parse('2026-12-08T12:00:00Z');
    let profileAttempt = 0;

    const env: SessionEnvironment = {
      getUrl: () => new URL('https://daymerit.test/?month=2026-12'),
      getHash: () => currentHash,
      replaceUrl: () => {},
      reloadPage: () => {},
      now: () => nowMs,
    };

    const api: SessionApiDeps & CalendarApiDeps = {
      async getProfile() {
        profileAttempt += 1;
        if (signedOutAuthMode === 'signed_out') {
          throw new ApiError('Unauthorized', 401);
        }
        if (signedOutAuthMode === 'switching-fail') {
          if (profileAttempt === 1) {
            return makeProfile('user-b');
          }
          throw new ApiError('Server unavailable', 503);
        }
        return makeProfile('user-a');
      },
      async updateProfile({ language, timeZone }) {
        return makeProfile('user-a', {
          ...(language ? { language } : {}),
          ...(timeZone ? { time_zone: timeZone } : {}),
        });
      },
      async getAuthOptions() {
        return { telegram: telegramAvailable };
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
          data: {
            month,
            days: [{ date: '2026-12-05', points: 5, count: 1 }],
            months: ['2026-12'],
            snapshot: 1,
          },
          etag: '"snap-1"',
        };
      },
      async getEventsPage() {
        return {
          changed: true,
          data: { events: [], nextCursor: null, snapshot: 1 },
          etag: '"ev-1"',
        };
      },
      async getEventById() {
        return null;
      },
      async getScoringGuide() {
        return { changed: false };
      },
    };

    const calendar = createCalendarStore(api);
    const session = createSessionStore(calendar, api, env);

    await session.refresh();
    assert.equal(session.phase.value, 'signed_out');
    const initialKey = session.authSessionKey.value;
    session.setSettingsOpen(true);

    // Passive refresh while still signed out must NOT bump authSessionKey or close Settings.
    nowMs += 5000;
    await session.refresh({ passive: true });
    assert.equal(session.authSessionKey.value, initialKey);
    assert.equal(session.settingsOpen.value, true);

    // Even if telegramAvailable flips while staying signed out, authSessionKey stays stable.
    telegramAvailable = false;
    await session.refresh({ passive: true });
    assert.equal(session.authSessionKey.value, initialKey);
    assert.equal(session.authBootstrap.value?.telegramAvailable, false);
    assert.equal(session.settingsOpen.value, true);

    // A new #email= token IS a genuine auth state change and increments authSessionKey.
    currentHash = `#email=${'c'.repeat(43)}`;
    await session.refresh();
    assert.equal(session.authSessionKey.value, initialKey + 1);
    assert.equal(session.settingsOpen.value, false);

    // B13.3: post-AccountChanged retry failure clears previous account private state and enters error phase.
    currentHash = '';
    signedOutAuthMode = 'user-a';
    await session.refresh();
    assert.equal(session.phase.value, 'authenticated');
    assert.equal(session.profile.value?.id, 'user-a');
    assert.equal(calendar.totals.value.get('2026-12-05'), 5);

    profileAttempt = 0;
    signedOutAuthMode = 'switching-fail';
    await session.refresh();
    assert.equal(session.phase.value, 'error');
    assert.equal(session.profile.value, null);
    assert.equal(calendar.totals.value.size, 0);

    // B13.2: NavigationStore clears guideReturnRoute/guideReturnSettings and cancels transition on sign-out/account switch.
    signedOutAuthMode = 'user-a';
    await session.refresh();
    let finishNavTransition!: () => void;
    let skippedOnSignOut = false;
    let navUrl = 'https://daymerit.test/?month=2026-12';
    const navBackTargets: Route[] = [];
    const navEnv: NavigationEnvironment = {
      getUrl: () => new URL(navUrl),
      createRouter: (_parse, _format, onRoute) => ({
        go: (route) => {
          navUrl = new URL(formatRouteHref(route), navUrl).href;
          onRoute(route);
        },
        back: (fallback) => {
          navBackTargets.push(fallback);
          onRoute(fallback);
        },
        destroy: () => {},
      }),
      startViewTransition: (cb) => {
        cb();
        return {
          finished: new Promise<void>((resolve) => {
            finishNavTransition = resolve;
          }),
          skipTransition: () => {
            skippedOnSignOut = true;
          },
        };
      },
      prefersReducedMotion: () => false,
    };
    const nav = createNavigationStore(session, calendar, navEnv);
    const unmountNav = nav.mount();
    nav.openConnectGuide();
    await Promise.resolve();

    // Start exiting connect guide (transition pending), then sign out before transition finishes.
    nav.leaveConnectGuide();
    await session.signOut();
    assert.equal(skippedOnSignOut, true);
    finishNavTransition();
    await Promise.resolve();
    assert.equal(session.settingsOpen.value, false);
    assert.equal(nav.activeModal.value === 'connections', false);
    assert.equal(navBackTargets.length, 1);
    unmountNav();

    // B7 & B14 #5/#6: CalendarStore loadMore/applySessionLoad race, cross-month reconcileOverview, and detailError/retryDetail.
    const staleLoadMoreGate = deferred<void>();
    const staleLoadMoreCursor = encodeEventCursor({
      date: '2026-12-05',
      time: '09:30',
      id: 'snap5-1',
    });
    let sessionBusy = false;
    let loadMoreApiCalls = 0;
    let detailFailOnce = true;
    const overviewMonthsFetched: string[] = [];

    const b7Api: CalendarApiDeps = {
      async getCalendarOverview({ month }) {
        overviewMonthsFetched.push(month);
        return {
          changed: true,
          data: {
            month,
            days: [{ date: `${month}-02`, points: month === '2026-11' ? 11 : 12, count: 1 }],
            months: ['2026-11', '2026-12'],
            snapshot: 7,
          },
          etag: `"${month}-7"`,
        };
      },
      async getEventsPage({ cursor, from }) {
        if (cursor) {
          loadMoreApiCalls += 1;
          await staleLoadMoreGate.promise;
          return {
            changed: true,
            data: {
              events: [makeEvent('stale-snap5-2', '2026-12-05')],
              nextCursor: null,
              snapshot: 5,
            },
            etag: null,
          };
        }
        if (from === '2026-11-30') {
          return {
            changed: true,
            data: {
              events: [makeEvent('week-evt', '2026-12-02')],
              nextCursor: null,
              snapshot: 7,
            },
            etag: '"wk-7"',
          };
        }
        return {
          changed: true,
          data: {
            events: [makeEvent('snap5-1', '2026-12-05')],
            nextCursor: staleLoadMoreCursor,
            snapshot: 5,
          },
          etag: '"p1-5"',
        };
      },
      async getEventById({ id }) {
        if (detailFailOnce) {
          detailFailOnce = false;
          throw new ApiError('Temporary outage', 503);
        }
        return makeEvent(id, '2026-12-05');
      },
    };

    const b7Store = createCalendarStore(b7Api);
    b7Store.connectSession({
      reloadSession: () => {},
      setSyncError: () => {},
      isSessionBusy: () => sessionBusy,
    });

    b7Store.applySessionLoad({
      accountId: 'user-a',
      switchedAccount: false,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [{ date: '2026-12-05', points: 2, count: 1 }],
          months: ['2026-11', '2026-12'],
          snapshot: 5,
        },
        etag: '"dec-5"',
      },
      redirectMonth: null,
      eventWindow: { key: '2026-12-05..2026-12-05', from: '2026-12-05', to: '2026-12-05' },
      eventWindowResult: {
        changed: true,
        data: {
          events: [makeEvent('snap5-1', '2026-12-05')],
          nextCursor: staleLoadMoreCursor,
          snapshot: 5,
        },
        etag: '"p1-5"',
      },
      resolvedEvent: null,
      missingEventId: null,
    });

    // B7: loadMoreEvents ignored while sessionBusy === true.
    sessionBusy = true;
    await b7Store.loadMoreEvents();
    assert.equal(loadMoreApiCalls, 0);
    sessionBusy = false;

    // B7: applySessionLoad with newer snapshot 6 aborts and discards in-flight snapshot 5 loadMoreEvents.
    const staleLoadMore = b7Store.loadMoreEvents();
    assert.equal(loadMoreApiCalls, 1);
    b7Store.applySessionLoad({
      accountId: 'user-a',
      switchedAccount: false,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [{ date: '2026-12-05', points: 6, count: 1 }],
          months: ['2026-11', '2026-12'],
          snapshot: 6,
        },
        etag: '"dec-6"',
      },
      redirectMonth: null,
      eventWindow: { key: '2026-12-05..2026-12-05', from: '2026-12-05', to: '2026-12-05' },
      eventWindowResult: {
        changed: true,
        data: {
          events: [makeEvent('fresh-snap6', '2026-12-05')],
          nextCursor: null,
          snapshot: 6,
        },
        etag: '"p1-6"',
      },
      resolvedEvent: null,
      missingEventId: null,
    });
    staleLoadMoreGate.resolve();
    await staleLoadMore;
    assert.deepEqual(
      b7Store.events.value.map((e) => e.id),
      ['fresh-snap6'],
    );

    // B14 #5: cross-month week panel switched to 2026-11 reconciles 2026-11 (not stale 2026-12).
    overviewMonthsFetched.length = 0;
    b7Store.syncRoute({
      view: 'week',
      anchor: new Date('2026-12-02T00:00:00Z'),
      monthAnchor: new Date('2026-11-01T00:00:00Z'),
      screen: 'period',
    });
    await vi.waitFor(() => assert.ok(b7Store.overviewMonth.value === '2026-11'), { interval: 1 });
    assert.equal(b7Store.overviewMonth.value, '2026-11');
    assert.equal(b7Store.totals.value.get('2026-11-02'), 11);

    // B14 #6: transient 503 on deep-linked event sets detailError and retryDetail recovers.
    b7Store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-05T00:00:00Z'),
      screen: 'event',
      eventId: 'evt-transient',
    });
    await vi.waitFor(() => assert.ok(b7Store.detailError.value?.eventId === 'evt-transient'), {
      interval: 1,
    });
    assert.equal(b7Store.detailError.value?.eventId, 'evt-transient');
    b7Store.retryDetail();
    await vi.waitFor(() => assert.ok(b7Store.resolvedEvents.value.has('evt-transient')), {
      interval: 1,
    });
    assert.equal(b7Store.detailError.value, null);
    assert.equal(b7Store.resolvedEvents.value.get('evt-transient')?.id, 'evt-transient');
  });
});
