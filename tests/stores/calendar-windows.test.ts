import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import { ApiError, type Activity, type CalendarOverview } from '../../src/client/api/index.js';
import {
  createCalendarStore,
  createNavigationStore,
  type CalendarApiDeps,
} from '../../src/client/stores/index.js';
import { encodeEventCursor } from '../../src/shared/calendar-api.js';
import { getLanguage } from '../../src/client/i18n/register.js';

import { makeProfile, makeEvent, deferred, sessionFixture } from '../helpers/client.js';
describe('client API transport and Preact signal stores', () => {
  test('CalendarStore handles derived totals, rapid month abort, lazy paging, cycle guards, and panel close abort', async () => {
    const novGate = deferred<CalendarOverview>();
    let novSignal: AbortSignal | undefined;
    let reloadCalls = 0;
    const cursor1 = encodeEventCursor({ date: '2026-12-05', time: '09:30', id: 'evt-1' });
    let page2Behavior: 'normal' | 'repeat' | 'conflict' = 'normal';

    const mockCalendarApi: CalendarApiDeps = {
      async getCalendarOverview({ month, expectedAccount, signal }) {
        assert.equal(expectedAccount, 'user-a');
        if (month === '2026-11') {
          novSignal = signal;
          const data = await novGate.promise;
          return { changed: true, data, etag: '"nov"' };
        }
        return {
          changed: true,
          data: {
            month,
            days:
              month === '2026-10'
                ? [
                    { date: '2026-10-03', points: 6, count: 1 },
                    { date: '2026-10-04', points: 0, count: 2 },
                  ]
                : [{ date: '2026-12-05', points: 4, count: 2 }],
            months: ['2026-10', '2026-11', '2026-12'],
            snapshot: 3,
          },
          etag: `"${month}"`,
        };
      },
      async getEventsPage({ cursor, expectedAccount }) {
        assert.equal(expectedAccount, 'user-a');
        if (!cursor) {
          return {
            changed: true,
            data: { events: [makeEvent('evt-1', '2026-12-05')], nextCursor: cursor1, snapshot: 3 },
            etag: '"p1"',
          };
        }
        if (page2Behavior === 'repeat') {
          return {
            changed: true,
            data: { events: [makeEvent('evt-2', '2026-12-05')], nextCursor: cursor1, snapshot: 3 },
            etag: null,
          };
        }
        if (page2Behavior === 'conflict') {
          throw new ApiError('Calendar changed.', 409);
        }
        return {
          changed: true,
          data: { events: [makeEvent('evt-2', '2026-12-05')], nextCursor: null, snapshot: 3 },
          etag: null,
        };
      },
      async getEventById({ id, expectedAccount }) {
        assert.equal(expectedAccount, 'user-a');
        return id === 'deep-1' ? makeEvent('deep-1', '2026-10-03') : null;
      },
    };

    const store = createCalendarStore(mockCalendarApi);
    store.connectSession({
      reloadSession: () => {
        reloadCalls += 1;
      },
      setSyncError: () => {},
      isSessionBusy: () => false,
    });

    // Seed initial December scope via applySessionLoad.
    store.applySessionLoad({
      accountId: 'user-a',
      switchedAccount: false,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [{ date: '2026-12-05', points: 4, count: 2 }],
          months: ['2026-10', '2026-11', '2026-12'],
          snapshot: 3,
        },
        etag: '"dec"',
      },
      redirectMonth: null,
      eventWindow: null,
      eventWindowResult: null,
      resolvedEvent: null,
      missingEventId: null,
    });
    assert.equal(store.totals.value.get('2026-12-05'), 4);

    // Rapid month switch: Nov starts, Oct immediately supersedes and aborts Nov.
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-11-01T00:00:00Z'),
      screen: 'calendar',
    });
    assert.equal(novSignal?.aborted, false);
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-10-01T00:00:00Z'),
      screen: 'calendar',
    });
    assert.equal(novSignal?.aborted, true);
    novGate.resolve({
      month: '2026-11',
      days: [{ date: '2026-11-11', points: 99, count: 1 }],
      months: ['2026-10', '2026-11', '2026-12'],
      snapshot: 3,
    });
    await vi.waitFor(() => assert.ok(store.overviewMonth.value === '2026-10'), { interval: 1 });
    assert.equal(store.overviewMonth.value, '2026-10');
    assert.equal(store.totals.value.get('2026-10-03'), 6);
    assert.equal(store.totals.value.get('2026-10-04'), 0);
    assert.equal(store.totals.value.get('2026-11-11'), undefined);

    // Open Dec 5 journal -> loads page 1, then lazy page 2.
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-05T00:00:00Z'),
      screen: 'journal',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    assert.equal(store.events.value.length, 1);
    assert.equal(store.eventsHasMore.value, true);

    await store.loadMoreEvents();
    assert.equal(store.events.value.length, 2);
    assert.equal(store.eventsHasMore.value, false);

    // Repeated cursor guard rejects cycles.
    page2Behavior = 'repeat';
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-06T00:00:00Z'),
      screen: 'journal',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    await store.loadMoreEvents();
    assert.equal(store.eventsError.value, 'Could not load activities.');

    // Conflict (409) on lazy page delegates to reloadSession.
    page2Behavior = 'conflict';
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-07T00:00:00Z'),
      screen: 'journal',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    await store.loadMoreEvents();
    assert.equal(reloadCalls, 1);

    // A missing deep link resolves to the calendar without a session reload.
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-10-01T00:00:00Z'),
      screen: 'event',
      eventId: 'missing-99',
    });
    await vi.waitFor(() => assert.ok(store.missingEventIds.value.has('missing-99')), {
      interval: 1,
    });
    assert.equal(store.missingEventIds.value.has('missing-99'), true);
    assert.equal(
      store.resolveRoute({
        view: 'month',
        anchor: new Date(),
        screen: 'event',
        eventId: 'missing-99',
      }).screen,
      'calendar',
    );

    // A7: abortPending clears loadingMore/loading, reconcileOverview aborts stale loadMonth, snapshot bumps clear caches.
    {
      const staleMonthGate = deferred<CalendarOverview>();
      const loadMoreGate = deferred<Activity>();
      const firstPageGate = deferred<Activity>();
      let overviewCallsForJan = 0;

      const raceApi: CalendarApiDeps = {
        async getCalendarOverview({ month, expectedAccount }) {
          assert.equal(expectedAccount, 'user-a');
          if (month === '2027-01') {
            overviewCallsForJan += 1;
            if (overviewCallsForJan === 1) {
              return { changed: true, data: await staleMonthGate.promise, etag: '"jan-stale"' };
            }
            return {
              changed: true,
              data: {
                month: '2027-01',
                days: [{ date: '2027-01-04', points: 8, count: 1 }],
                months: ['2026-12', '2027-01'],
                snapshot: 5,
              },
              etag: '"jan-fresh"',
            };
          }
          return {
            changed: true,
            data: {
              month,
              days: [{ date: '2026-12-05', points: 4, count: 1 }],
              months: ['2026-12', '2027-01'],
              snapshot: 3,
            },
            etag: '"dec-3"',
          };
        },
        async getEventsPage({ from, cursor, expectedAccount }) {
          assert.equal(expectedAccount, 'user-a');
          if (from === '2027-01-04') {
            return {
              changed: true,
              data: {
                events: [makeEvent('jan-1', '2027-01-04')],
                nextCursor: null,
                snapshot: 5,
              },
              etag: '"jan-ev"',
            };
          }
          if (from === '2026-12-08') {
            await firstPageGate.promise;
            return {
              changed: true,
              data: { events: [makeEvent('dec-8', '2026-12-08')], nextCursor: null, snapshot: 3 },
              etag: '"dec-8"',
            };
          }
          if (cursor) {
            await loadMoreGate.promise;
          }
          return {
            changed: true,
            data: {
              events: [makeEvent('dec-5', '2026-12-05')],
              nextCursor: cursor ? null : cursor1,
              snapshot: 3,
            },
            etag: '"dec-p1"',
          };
        },
        async getEventById() {
          return null;
        },
      };

      const raceStore = createCalendarStore(raceApi);
      raceStore.applySessionLoad({
        accountId: 'user-a',
        switchedAccount: false,
        overviewMonth: '2026-12',
        overviewResult: {
          changed: true,
          data: {
            month: '2026-12',
            days: [{ date: '2026-12-05', points: 4, count: 1 }],
            months: ['2026-12', '2027-01'],
            snapshot: 3,
          },
          etag: '"dec-3"',
        },
        redirectMonth: null,
        eventWindow: { key: '2026-12-05..2026-12-05', from: '2026-12-05', to: '2026-12-05' },
        eventWindowResult: {
          changed: true,
          data: {
            events: [makeEvent('dec-5', '2026-12-05')],
            nextCursor: cursor1,
            snapshot: 3,
          },
          etag: '"dec-p1"',
        },
        resolvedEvent: makeEvent('resolved-old', '2026-12-05'),
        missingEventId: 'missing-old',
      });

      // A7.1a: abortPending during loadMoreEvents resets loadingMore immediately.
      const loadMoreRun = raceStore.loadMoreEvents();
      assert.equal(raceStore.eventsLoadingMore.value, true);
      raceStore.abortPending();
      assert.equal(raceStore.eventsLoadingMore.value, false);
      assert.equal(raceStore.events.value.length, 1);
      loadMoreGate.resolve(makeEvent('ignored', '2026-12-05'));
      await loadMoreRun;

      // A7.1b: abortPending during loadFirstEventsPage resets empty loading window so retry works.
      raceStore.syncRoute({
        view: 'month',
        anchor: new Date('2026-12-08T00:00:00Z'),
        screen: 'journal',
      });
      assert.equal(raceStore.eventsLoading.value, true);
      raceStore.abortPending();
      assert.equal(raceStore.eventsLoading.value, false);
      assert.equal(raceStore.eventWindow.value.key, null);
      firstPageGate.resolve(makeEvent('dec-8', '2026-12-08'));

      // A7.2 & A7.3: reconcileOverview aborts stale loadMonth and clears old resolved/missing caches.
      raceStore.syncRoute({
        view: 'month',
        anchor: new Date('2027-01-04T00:00:00Z'),
        screen: 'journal',
      });
      await vi.waitFor(() => assert.ok(raceStore.overviewSnapshot.value === 5), { interval: 1 });
      assert.equal(raceStore.overviewSnapshot.value, 5);
      assert.equal(raceStore.totals.value.get('2027-01-04'), 8);
      assert.equal(raceStore.resolvedEvents.value.size, 0);
      assert.equal(raceStore.missingEventIds.value.size, 0);

      staleMonthGate.resolve({
        month: '2027-01',
        days: [{ date: '2027-01-04', points: 99, count: 1 }],
        months: ['2026-12', '2027-01'],
        snapshot: 3,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(raceStore.overviewSnapshot.value, 5);
      assert.equal(raceStore.totals.value.get('2027-01-04'), 8);
    }
  });

  test('CalendarStore caches settled event windows per snapshot and account without leaking stale data', async () => {
    const requestedRanges: string[] = [];
    const slowDayGate = deferred<void>();
    let slowDaySignal: AbortSignal | undefined;
    let activeSnapshot = 3;
    let weekHasMore = false;
    const weekCursor = encodeEventCursor({ date: '2026-12-03', time: '09:30', id: 'wk-2' });

    const api: CalendarApiDeps = {
      async getCalendarOverview({ month }) {
        return {
          changed: true,
          data: {
            month,
            days: [
              { date: '2026-12-02', points: 3, count: 1 },
              { date: '2026-12-03', points: 4, count: 1 },
              { date: '2026-12-09', points: 5, count: 1 },
            ],
            months: ['2026-12'],
            snapshot: activeSnapshot,
          },
          etag: `"cal-${activeSnapshot}"`,
        };
      },
      async getEventsPage({ from, to, signal }) {
        const key = `${from}..${to}`;
        requestedRanges.push(key);
        if (key === '2026-12-09..2026-12-09') {
          slowDaySignal = signal;
          await slowDayGate.promise;
          return {
            changed: true,
            data: {
              events: [makeEvent('slow-day9', '2026-12-09')],
              nextCursor: null,
              snapshot: activeSnapshot,
            },
            etag: `"d9-${activeSnapshot}"`,
          };
        }
        if (key === '2026-11-30..2026-12-06') {
          return {
            changed: true,
            data: {
              events: [makeEvent('wk-1', '2026-12-02'), makeEvent('wk-2', '2026-12-03')],
              nextCursor: weekHasMore ? weekCursor : null,
              snapshot: activeSnapshot,
            },
            etag: `"wk-${activeSnapshot}"`,
          };
        }
        return {
          changed: true,
          data: {
            events: [makeEvent(`evt-${from}-${activeSnapshot}`, from ?? '2026-12-02')],
            nextCursor: null,
            snapshot: activeSnapshot,
          },
          etag: `"ev-${from}-${activeSnapshot}"`,
        };
      },
      async getEventById() {
        return null;
      },
    };

    const store = createCalendarStore(api);
    store.applySessionLoad({
      accountId: 'user-a',
      switchedAccount: false,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [
            { date: '2026-12-02', points: 3, count: 1 },
            { date: '2026-12-03', points: 4, count: 1 },
            { date: '2026-12-09', points: 5, count: 1 },
          ],
          months: ['2026-12'],
          snapshot: 3,
        },
        etag: '"cal-3"',
      },
      redirectMonth: null,
      eventWindow: null,
      eventWindowResult: null,
      resolvedEvent: null,
      missingEventId: null,
    });

    // Load complete week window (nextCursor: null) -> contained days slice instantly without fetching.
    store.syncRoute({
      view: 'week',
      anchor: new Date('2026-12-02T00:00:00Z'),
      monthAnchor: new Date('2026-12-01T00:00:00Z'),
      screen: 'period',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    assert.deepEqual(requestedRanges, ['2026-11-30..2026-12-06']);

    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, false);
    assert.deepEqual(
      store.events.value.map((e) => e.id),
      ['wk-1'],
    );
    assert.deepEqual(requestedRanges, ['2026-11-30..2026-12-06']);

    // Switch to uncached slow day 9 -> starts fetch; switching back to cached day 2 aborts day 9 immediately.
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-09T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, true);
    assert.equal(store.events.value.length, 0);
    assert.equal(slowDaySignal?.aborted, false);

    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(slowDaySignal?.aborted, true);
    assert.equal(store.eventsLoading.value, false);
    assert.deepEqual(
      store.events.value.map((e) => e.id),
      ['wk-1'],
    );

    slowDayGate.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(
      store.events.value.map((e) => e.id),
      ['wk-1'],
    );

    // Incomplete covering week (nextCursor !== null) is NOT sliced for a single day.
    activeSnapshot = 4;
    weekHasMore = true;
    store.applySessionLoad({
      accountId: 'user-a',
      switchedAccount: false,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [{ date: '2026-12-02', points: 3, count: 1 }],
          months: ['2026-12'],
          snapshot: 4,
        },
        etag: '"cal-4"',
      },
      redirectMonth: null,
      eventWindow: null,
      eventWindowResult: null,
      resolvedEvent: null,
      missingEventId: null,
    });
    requestedRanges.length = 0;
    store.syncRoute({
      view: 'week',
      anchor: new Date('2026-12-02T00:00:00Z'),
      monthAnchor: new Date('2026-12-01T00:00:00Z'),
      screen: 'period',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, true);
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    assert.deepEqual(requestedRanges, ['2026-11-30..2026-12-06', '2026-12-02..2026-12-02']);

    // Revisiting day 2 after it was fetched is an exact cache hit (no new fetch, no loading).
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-03T00:00:00Z'),
      screen: 'journal',
    });
    await vi.waitFor(() => assert.ok(!store.eventsLoading.value), { interval: 1 });
    const countBeforeRevisit = requestedRanges.length;
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, false);
    assert.equal(requestedRanges.length, countBeforeRevisit);
    assert.deepEqual(
      store.events.value.map((e) => e.id),
      ['evt-2026-12-02-4'],
    );

    // Account switch clears cached windows so user-b never sees user-a's cached events.
    activeSnapshot = 4;
    store.applySessionLoad({
      accountId: 'user-b',
      switchedAccount: true,
      overviewMonth: '2026-12',
      overviewResult: {
        changed: true,
        data: {
          month: '2026-12',
          days: [{ date: '2026-12-02', points: 9, count: 1 }],
          months: ['2026-12'],
          snapshot: 4,
        },
        etag: '"cal-b-4"',
      },
      redirectMonth: null,
      eventWindow: null,
      eventWindowResult: null,
      resolvedEvent: null,
      missingEventId: null,
    });
    const countBeforeSwitchFetch = requestedRanges.length;
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, true);
    assert.equal(requestedRanges.length, countBeforeSwitchFetch + 1);
  });
});
test('an abort-insensitive overview cannot commit after a newer account reuses the event ID', async () => {
  const { account, api, calendar, session, env } = sessionFixture('/event/same');
  const nav = createNavigationStore(session, calendar, {
    getUrl: env.getUrl,
    createRouter: () => ({ go() {}, back() {}, destroy() {} }),
    prefersReducedMotion: () => true,
  });
  const unmount = nav.mount();
  try {
    await session.refresh();
    assert.equal(calendar.overviewMonth.peek(), '2025-02');
    assert.equal(calendar.eventFor(nav.route.peek())?.user_id, 'a');
    const started = deferred();
    const gate = deferred();
    const overview = api.getCalendarOverview;
    api.getCalendarOverview = async (params) => {
      if (params.expectedAccount === 'a') {
        started.resolve();
        await gate.promise;
      }
      return overview(params);
    };
    const delayed = session.refresh();
    await started.promise;
    account.profile = makeProfile('b', { language: 'fr' });
    await session.refresh();
    gate.resolve();
    await delayed;
    assert.equal(getLanguage(), 'fr');
    assert.equal(session.profile.peek()?.id, 'b');
    assert.equal(calendar.eventFor(nav.route.peek())?.user_id, 'b');
    assert.ok(!Object.hasOwn(nav.navState.peek().previous ?? {}, 'event'));
    assert.equal(calendar.eventsById.peek().get('same')?.user_id, 'b');
    await session.signOut();
    assert.equal(calendar.eventFor(nav.route.peek()), undefined);
    assert.equal(nav.navState.peek().previous, undefined);
    assert.equal(calendar.eventsById.peek().size, 0);
  } finally {
    unmount();
  }
});
