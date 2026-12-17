import assert from 'node:assert/strict';
import { pendingApproval, promptForApproval } from '../src/client/api/approval.js';
import { afterEach, describe, test, vi } from 'vitest';
import {
  ApiError,
  connectionsPagePath,
  getTelegramLinkStatus,
  isConflictError,
  isUnauthorizedError,
  listConnections,
  oauthConsentDecisionSchema,
  parseRetryAfterSeconds,
  requestConditionalJson,
  requestJson,
  startTelegramLink,
  type Activity,
  type CalendarOverview,
  type Profile,
} from '../src/client/api/index.js';
import {
  createCalendarStore,
  createNavigationStore,
  createSessionStore,
  type CalendarApiDeps,
  type NavigationEnvironment,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../src/client/stores/index.js';
import { calendarDate, iso, type Route } from '../src/client/calendar/model.js';
import { formatRouteHref, parseRoute } from '../src/client/calendar/route-url.js';
import { createHistoryRouter } from '../src/client/stores/navigation-store.js';
import { encodeEventCursor } from '../src/shared/calendar-api.js';
import { encodeConnectionCursor } from '../src/shared/connections-api.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../src/shared/config.js';
import { z } from 'zod';
import { getLanguage } from '../src/client/i18n/register.js';
import { matchAppPath } from '../src/shared/app-routes.js';

function makeProfile(id: string, overrides: Partial<Profile> = {}): Profile {
  return {
    id,
    language: 'en',
    time_zone: 'UTC',
    created_at: '2026-12-01',
    email: `${id}@example.test`,
    emailVerified: true,
    telegram: null,
    whatsapp: { implemented: false, linked: false },
    ...overrides,
  };
}

function makeEvent(id: string, date: string, userId = 'user-a', points = 2): Activity {
  return {
    id,
    user_id: userId,
    date,
    time: '09:30',
    title: `Activity ${id}`,
    points,
    context: '',
    description: '',
    version: 1,
    created_at: date,
    updated_at: date,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('client API transport and Preact signal stores', () => {
  const originalGlobalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalGlobalFetch;
  });

  // 1. Transport layer: headers, no-store, 304, structured ApiError, no automatic retries.
  test('transport layer enforces headers, no-store, 304, structured ApiError, Retry-After, and no automatic retries', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    let responder: (url: string, init?: RequestInit) => Response = () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 });

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return responder(url, init);
    };

    try {
      const schema = z.object({ ok: z.boolean() });
      const res = await requestJson('/api/profile', {
        method: 'PATCH',
        data: { language: 'en' },
        expectedAccount: 'user-a',
        headers: { [ACCOUNT_PRECONDITION_HEADER]: 'stale-account' },
        schema,
      });
      assert.deepEqual(res, { ok: true });
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.init?.cache, 'no-store');
      assert.equal(calls[0]?.init?.credentials, 'same-origin');
      const headers = new Headers(calls[0]?.init?.headers);
      assert.equal(headers.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');
      assert.equal(headers.get('Content-Type'), 'application/json');

      responder = () => new Response(null, { status: 304 });
      const notModified = await requestConditionalJson('/api/rubric', {
        schema,
        expectedAccount: 'user-a',
        etag: '"v1"',
      });
      assert.deepEqual(notModified, { changed: false });
      const condHeaders = new Headers(calls[1]?.init?.headers);
      assert.equal(condHeaders.get('If-None-Match'), '"v1"');

      responder = () =>
        new Response(JSON.stringify({ error: 'Calendar changed.' }), { status: 409 });
      await assert.rejects(
        requestJson('/api/profile', { method: 'PATCH', data: { language: 'de' } }),
        (error: unknown) =>
          isConflictError(error) && error instanceof ApiError && error.status === 409,
      );
      // Single call — no automatic write retry.
      assert.equal(calls.length, 3);

      responder = () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      await assert.rejects(requestJson('/api/profile'), (error: unknown) =>
        isUnauthorizedError(error),
      );

      // Telegram link start pins expectedAccount; challenge-scoped status poll omits it for adoption.
      responder = () =>
        new Response(
          JSON.stringify({
            botUrl: 'https://t.me/daymerit_bot?start=tok-1',
            challenge: 'tok-1',
            expiresAt: 1_900_000_000_000,
          }),
          { status: 200 },
        );
      await startTelegramLink({ expectedAccount: 'user-a' });
      const startHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(startHeaders.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');

      responder = () => new Response(JSON.stringify({ status: 'approved' }), { status: 200 });
      const linkStatus = await getTelegramLinkStatus({ challenge: 'tok-1' });
      assert.deepEqual(linkStatus, { status: 'approved' });
      const statusHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(statusHeaders.get(ACCOUNT_PRECONDITION_HEADER), null);

      // Retry-After parsing and propagation (bounded, never auto-retried at transport layer).
      assert.equal(parseRetryAfterSeconds('12'), 12);
      assert.equal(parseRetryAfterSeconds('999999'), 3600);
      assert.equal(parseRetryAfterSeconds('0'), 0);
      assert.equal(parseRetryAfterSeconds('-5'), undefined);
      assert.equal(parseRetryAfterSeconds('not-a-date'), undefined);
      const futureDate = new Date(Date.now() + 25_000).toUTCString();
      const parsedFuture = parseRetryAfterSeconds(futureDate);
      assert.ok(parsedFuture !== undefined && parsedFuture >= 20 && parsedFuture <= 30);

      const callsBefore429: number = calls.length;
      responder = () =>
        new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
          status: 429,
          headers: { 'Retry-After': '17' },
        });
      await assert.rejects(
        requestJson('/api/events'),
        (error: unknown) =>
          error instanceof ApiError && error.status === 429 && error.retryAfterSeconds === 17,
      );
      assert.equal(calls.length, callsBefore429 + 1);

      responder = () =>
        new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
          status: 429,
          headers: { 'Retry-After': '99999' },
        });
      await assert.rejects(
        requestConditionalJson('/api/rubric', { schema }),
        (error: unknown) =>
          error instanceof ApiError && error.status === 429 && error.retryAfterSeconds === 3600,
      );

      // A26: Non-OK body SyntaxError falls back to ApiError, while AbortError during json() rethrows.
      responder = () => new Response('<html>502 Bad Gateway</html>', { status: 502 });
      await assert.rejects(
        requestJson('/api/profile', { fallbackError: 'Could not load activities.' }),
        (error: unknown) => error instanceof ApiError && error.status === 502,
      );

      const abortController = new AbortController();
      globalThis.fetch = async (_input, init) => {
        const fakeResponse = new Response(null, { status: 500 });
        Object.defineProperty(fakeResponse, 'json', {
          value: async () => {
            abortController.abort();
            assert.equal(init?.signal?.aborted, true);
            throw new DOMException('Aborted', 'AbortError');
          },
        });
        return fakeResponse;
      };
      await assert.rejects(requestJson('/api/profile', { signal: abortController.signal }), {
        name: 'AbortError',
      });

      // B14 #7: oauthConsentDecisionSchema restricts redirects to https or loopback http.
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'https://assistant.example/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://127.0.0.1:8770/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://localhost:3000/cb' }).success,
        true,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'javascript:alert(1)' }).success,
        false,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'data:text/html,hi' }).success,
        false,
      );
      assert.equal(
        oauthConsentDecisionSchema.safeParse({ redirect: 'http://evil.example/cb' }).success,
        false,
      );

      // B5: listConnections preserves scope/created_at and keyset nextCursor.
      const nextConnCursor = encodeConnectionCursor({ created_at: 1765195200, id: 'grant-1' });
      assert.equal(connectionsPagePath(), '/api/oauth/connections');
      assert.equal(
        connectionsPagePath({ cursor: nextConnCursor }),
        `/api/oauth/connections?cursor=${encodeURIComponent(nextConnCursor)}`,
      );
      globalThis.fetch = async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            connections: [
              {
                id: 'grant-1',
                name: 'ChatGPT',
                scope: 'calendar:read calendar:write',
                created_at: 1765195200,
              },
            ],
            nextCursor: nextConnCursor,
          }),
          { status: 200 },
        );
      };
      const connPage = await listConnections({ expectedAccount: 'user-a', cursor: nextConnCursor });
      assert.equal(connPage.connections.length, 1);
      assert.equal(connPage.connections[0]?.scope, 'calendar:read calendar:write');
      assert.equal(connPage.connections[0]?.created_at, 1765195200);
      assert.equal(connPage.nextCursor, nextConnCursor);
      const connHeaders = new Headers(calls.at(-1)?.init?.headers);
      assert.equal(connHeaders.get(ACCOUNT_PRECONDITION_HEADER), 'user-a');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // 2. CalendarStore: derived totals, rapid month abort, lazy paging, cycle guard, panel close abort.
  test('CalendarStore handles derived totals, rapid month abort, lazy paging, cycle guards, and panel close abort', async () => {
    const novGate = deferred<CalendarOverview>();
    let novSignal: AbortSignal | undefined;
    let reloadCalls = 0;
    let detailResolved = 0;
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
      onEventResolved: () => {
        detailResolved += 1;
      },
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
    await new Promise((r) => setTimeout(r, 10));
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
    await new Promise((r) => setTimeout(r, 10));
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
    await new Promise((r) => setTimeout(r, 10));
    await store.loadMoreEvents();
    assert.equal(store.eventsError.value, 'Could not load activities.');

    // Conflict (409) on lazy page delegates to reloadSession.
    page2Behavior = 'conflict';
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-07T00:00:00Z'),
      screen: 'journal',
    });
    await new Promise((r) => setTimeout(r, 10));
    await store.loadMoreEvents();
    assert.equal(reloadCalls, 1);

    // Deep link 404 records missingEventIds and signals onEventResolved.
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-10-01T00:00:00Z'),
      screen: 'event',
      eventId: 'missing-99',
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(store.missingEventIds.value.has('missing-99'), true);
    assert.equal(detailResolved, 1);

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
      await new Promise((r) => setTimeout(r, 10));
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
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(raceStore.overviewSnapshot.value, 5);
      assert.equal(raceStore.totals.value.get('2027-01-04'), 8);
    }
  });

  // 3. SessionStore: boot without fetching events, bare-URL redirect, account switch retry, sign-out reset.
  test('SessionStore boots without fetching events, redirects bare URLs, retries account switches, and resets on sign-out', async () => {
    let currentUrl = 'https://daymerit.test/?lang=de';
    const replacedUrls: string[] = [];
    let reloads = 0;
    let activeAccount: 'a' | 'b' = 'a';
    let switchMidFlight = false;
    let eventsPageCalls = 0;
    const overviewMonthsRequested: string[] = [];

    const env: SessionEnvironment = {
      getUrl: () => new URL(currentUrl),
      getHash: () => '',
      replaceUrl: (href) => {
        replacedUrls.push(href);
        currentUrl = `https://daymerit.test${href}`;
      },
      reloadPage: () => {
        reloads += 1;
      },
      now: () => Date.parse('2027-02-15T12:00:00Z'),
    };

    const api: SessionApiDeps & CalendarApiDeps = {
      async getProfile() {
        if (switchMidFlight) {
          switchMidFlight = false;
          activeAccount = 'b';
          return makeProfile('user-a');
        }
        return activeAccount === 'a' ? makeProfile('user-a') : makeProfile('user-b');
      },
      async updateProfile({ language, timeZone }) {
        return makeProfile(activeAccount === 'a' ? 'user-a' : 'user-b', {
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
      async getCalendarOverview({ month, expectedAccount }) {
        const currentId = activeAccount === 'a' ? 'user-a' : 'user-b';
        if (expectedAccount !== currentId) {
          throw new ApiError('Calendar changed.', 409);
        }
        overviewMonthsRequested.push(month);
        if (activeAccount === 'b') {
          return {
            changed: true,
            data: {
              month,
              days: [{ date: '2026-12-09', points: 9, count: 1 }],
              months: ['2026-12'],
              snapshot: 2,
            },
            etag: '"cal-b"',
          };
        }
        return {
          changed: true,
          data: {
            month,
            days: month === '2026-12' ? [{ date: '2026-12-05', points: 5, count: 1 }] : [],
            months: ['2026-12'],
            snapshot: 1,
          },
          etag: `"cal-a-${month}"`,
        };
      },
      async getEventsPage() {
        eventsPageCalls += 1;
        return {
          changed: true,
          data: { events: [], nextCursor: null, snapshot: 1 },
          etag: '"ev"',
        };
      },
      async getEventById() {
        return null;
      },
      async getScoringGuide({ expectedAccount }) {
        const currentId = activeAccount === 'a' ? 'user-a' : 'user-b';
        if (expectedAccount !== currentId) {
          throw new ApiError('Calendar changed.', 409);
        }
        return {
          changed: true,
          data: { notes: `Guide ${currentId}`, rules: [], version: 1, updatedAt: '2026-12-08' },
          etag: `"g-${currentId}"`,
        };
      },
    };

    const calendar = createCalendarStore(api);
    const session = createSessionStore(calendar, api, env);

    // Initial bare-root boot jumps to latest populated month (2026-12) without fetching /api/events.
    await session.refresh();
    assert.equal(session.phase.value, 'authenticated');
    assert.equal(session.profile.value?.id, 'user-a');
    assert.equal(calendar.overviewMonth.value, '2026-12');
    assert.equal(calendar.totals.value.get('2026-12-05'), 5);
    assert.equal(eventsPageCalls, 0);
    assert.equal(replacedUrls.length, 1);
    assert.ok(replacedUrls[0]?.includes('/month/2026-12'));
    assert.ok(replacedUrls[0]?.includes('lang=de'), 'redirectMonth preserves ?lang= preview param');
    assert.equal(overviewMonthsRequested.at(-1), '2026-12');

    // Functional setProfile preserves concurrent fields and ignores foreign account IDs.
    session.setProfile((current) => ({ ...current, language: 'fr' }));
    assert.equal(session.profile.value?.language, 'fr');
    session.setProfile(makeProfile('foreign-user', { language: 'de' }));
    assert.equal(session.profile.value?.id, 'user-a');
    assert.equal(session.profile.value?.language, 'fr');

    // Mid-flight account switch (409 on overview precondition) retries cleanly and clears old totals.
    switchMidFlight = true;
    await session.refresh();
    assert.equal(session.profile.value?.id, 'user-b');
    assert.equal(calendar.totals.value.get('2026-12-09'), 9);
    assert.equal(calendar.totals.value.get('2026-12-05'), undefined);
    assert.equal(session.scoringGuide.value.notes, 'Guide user-b');

    // Sign out erases private state even if the browser has not completed its reload.
    session.setSettingsOpen(true);
    session.setMonthPickerOpen(true);
    await session.signOut();
    assert.equal(calendar.overviewMonth.value, null);
    assert.equal(calendar.totals.value.size, 0);
    assert.equal(session.profile.value, null);
    assert.deepEqual(session.scoringGuide.value, { notes: '', rules: [] });
    assert.equal(session.oauthRequest.value, null);
    assert.equal(session.authBootstrap.value, null);
    assert.equal(session.settingsOpen.value, false);
    assert.equal(session.monthPickerOpen.value, false);
    assert.equal(session.phase.value, 'signed_out');
    assert.equal(reloads, 1);
  });

  // 4. SessionStore: same-account OAuth verification refresh and single-flight signOut concurrency.
  test('SessionStore refreshes pending OAuth profile on same-account verification and single-flights sign-out', async () => {
    const rawOAuth = JSON.stringify({ client_id: 'assistant-client' });
    const currentUrl = `https://daymerit.test/?month=2026-12&oauth=${encodeURIComponent(rawOAuth)}`;
    let currentProfile = makeProfile('user-a', {
      email: 'a@example.test',
      emailVerified: false,
    });
    let profileCalls = 0;
    let holdProfile = false;
    let heldProfileSignal: AbortSignal | undefined;
    let heldProfileGate = deferred<Profile>();
    let logoutCalls = 0;
    let logoutSignal: AbortSignal | undefined;
    let logoutGate = deferred<void>();
    let reloads = 0;

    const env: SessionEnvironment = {
      getUrl: () => new URL(currentUrl),
      getHash: () => '',
      replaceUrl: () => {},
      reloadPage: () => {
        reloads += 1;
      },
      now: () => Date.parse('2026-12-08T12:00:00Z'),
    };

    const api: SessionApiDeps & CalendarApiDeps = {
      async getProfile({ signal } = {}) {
        profileCalls += 1;
        if (holdProfile) {
          holdProfile = false;
          heldProfileSignal = signal;
          return heldProfileGate.promise;
        }
        return currentProfile;
      },
      async updateProfile({ language, timeZone }) {
        return makeProfile(currentProfile.id, {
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
      async logoutSession({ signal } = {}) {
        logoutCalls += 1;
        logoutSignal = signal;
        await logoutGate.promise;
        return { ok: true };
      },
      async getCalendarOverview({ month, expectedAccount }) {
        assert.equal(expectedAccount, currentProfile.id);
        return {
          changed: true,
          data: {
            month,
            days: [{ date: '2026-12-05', points: 4, count: 1 }],
            months: ['2026-12'],
            snapshot: 1,
          },
          etag: '"cal-a"',
        };
      },
      async getEventsPage({ expectedAccount }) {
        assert.equal(expectedAccount, currentProfile.id);
        return {
          changed: true,
          data: { events: [], nextCursor: null, snapshot: 1 },
          etag: '"ev-a"',
        };
      },
      async getEventById() {
        return null;
      },
      async getScoringGuide({ expectedAccount }) {
        assert.equal(expectedAccount, currentProfile.id);
        return {
          changed: true,
          data: { notes: 'Guide A', rules: [], version: 1, updatedAt: '2026-12-08' },
          etag: '"g-a"',
        };
      },
    };

    const calendar = createCalendarStore(api);
    const session = createSessionStore(calendar, api, env);

    // Initial boot opens OAuth consent with unverified profile.
    await session.refresh();
    const initialOAuth = session.oauthRequest.value;
    assert.ok(initialOAuth);
    assert.equal(initialOAuth.profile.emailVerified, false);

    // Same-account refresh without email/verification change preserves object identity.
    await session.refresh();
    assert.strictEqual(session.oauthRequest.value, initialOAuth);

    // Same-account refresh after email verification updates the pending OAuth profile.
    currentProfile = makeProfile('user-a', {
      email: 'a@example.test',
      emailVerified: true,
    });
    await session.refresh();
    assert.notStrictEqual(session.oauthRequest.value, initialOAuth);
    assert.equal(session.oauthRequest.value?.raw, rawOAuth);
    assert.equal(session.oauthRequest.value?.profile.emailVerified, true);

    // Local setProfile updates pending OAuth email when email changes on same account.
    session.setProfile((current) => ({ ...current, email: 'updated@example.test' }));
    assert.equal(session.oauthRequest.value?.profile.email, 'updated@example.test');

    // Closing OAuth stays closed even after further same-account verification changes and strips ?oauth=.
    const replacedOAuthUrls: string[] = [];
    env.replaceUrl = (href) => {
      replacedOAuthUrls.push(href);
    };
    session.closeOAuth();
    assert.equal(replacedOAuthUrls.length, 1);
    assert.equal(replacedOAuthUrls[0]?.includes('oauth='), false);
    currentProfile = makeProfile('user-a', {
      email: 'a@example.test',
      emailVerified: false,
    });
    await session.refresh();
    assert.equal(session.oauthRequest.value, null);

    // Single-flight signOut ignores repeated calls and concurrent refreshes, and recovers on failure.
    logoutGate = deferred<void>();
    const profileCallsBeforeLogout = profileCalls;
    const firstSignOut = session.signOut();
    const secondSignOut = session.signOut();
    assert.strictEqual(firstSignOut, secondSignOut);
    assert.equal(session.signingOut.value, true);
    assert.equal(session.isRefreshing(), true);
    assert.equal(logoutCalls, 1);
    assert.equal(logoutSignal?.aborted, false);

    await session.refresh({ passive: true });
    await session.refresh();
    assert.equal(profileCalls, profileCallsBeforeLogout);
    assert.equal(logoutSignal?.aborted, false);

    logoutGate.reject(new ApiError('Logout failed.', 500));
    await assert.rejects(firstSignOut, /Logout failed/);
    await assert.rejects(secondSignOut, /Logout failed/);
    assert.equal(session.signingOut.value, false);
    assert.equal(session.isRefreshing(), false);
    assert.equal(session.phase.value, 'authenticated');
    assert.equal(reloads, 0);

    // After failed logout, refresh works again.
    await session.refresh();
    assert.equal(profileCalls, profileCallsBeforeLogout + 1);

    // Successful signOut aborts an in-flight refresh, ignores new refreshes, and leaks no stale state.
    holdProfile = true;
    heldProfileGate = deferred<Profile>();
    const staleRefresh = session.refresh();
    assert.equal(heldProfileSignal?.aborted, false);

    session.setSettingsOpen(true);
    session.setMonthPickerOpen(true);
    session.setSyncError('Temporary sync issue');
    logoutGate = deferred<void>();
    const signOutA = session.signOut();
    const signOutB = session.signOut();
    assert.strictEqual(signOutA, signOutB);
    assert.equal(heldProfileSignal?.aborted, true);
    assert.equal(logoutCalls, 2);

    const profileCallsDuringSignOut = profileCalls;
    await session.refresh();
    assert.equal(profileCalls, profileCallsDuringSignOut);
    assert.equal(logoutSignal?.aborted, false);

    logoutGate.resolve();
    await Promise.all([signOutA, signOutB]);
    heldProfileGate.resolve(makeProfile('user-a', { language: 'de', emailVerified: true }));
    await staleRefresh;

    assert.equal(session.signingOut.value, false);
    assert.equal(session.isRefreshing(), false);
    assert.equal(session.phase.value, 'signed_out');
    assert.equal(session.profile.value, null);
    assert.equal(session.oauthRequest.value, null);
    assert.equal(session.syncError.value, null);
    assert.equal(session.settingsOpen.value, false);
    assert.equal(session.monthPickerOpen.value, false);
    assert.equal(calendar.totals.value.size, 0);
    assert.equal(reloads, 1);
  });

  // 5. SessionStore deep-link freshness (A7.3) & NavigationStore date boundaries/transitions (A24, A21, B2.3).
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
    session.setConnectionsOpen(false);
    nav.openConnectGuide();
    await Promise.resolve();
    assert.equal(nav.isGuide.value, true);

    assert.equal(transitionSkipped, false);
    nav.leaveConnectGuide();
    assert.equal(session.connectionsOpen.value, false);
    // Interrupt exit transition with a snapshot sync before transition.finished resolves.
    session.bumpSnapshotVersion();
    assert.equal(transitionSkipped, true);
    assert.equal(session.connectionsOpen.value, true);
    finishTransition();
    await Promise.resolve();

    // Subsequent direct visit to connect guide uses current anchor (guideReturnRoute was cleared).
    session.setConnectionsOpen(false);
    routeListener!({ view: 'month', anchor: calendarDate(2027, 4, 1), screen: 'connect' });
    navigatedRoutes.length = 0;
    nav.leaveConnectGuide();
    assert.equal(iso(navigatedRoutes[0]!.anchor), '2027-05-01');
    finishTransition();
    await Promise.resolve();

    unmountNav();
  });

  // 6. Final review client regressions: B4 signed-out focus, B7 refresh/loadMore race, B13 privacy leaks, B14 #5/#6.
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
    assert.equal(session.connectionsOpen.value, false);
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
      onEventResolved: () => {},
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
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(b7Store.overviewMonth.value, '2026-11');
    assert.equal(b7Store.totals.value.get('2026-11-02'), 11);

    // B14 #6: transient 503 on deep-linked event sets detailError and retryDetail recovers.
    b7Store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-05T00:00:00Z'),
      screen: 'event',
      eventId: 'evt-transient',
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(b7Store.detailError.value?.eventId, 'evt-transient');
    b7Store.retryDetail();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(b7Store.detailError.value, null);
    assert.equal(b7Store.resolvedEvents.value.get('evt-transient')?.id, 'evt-transient');
  });

  // 7. CalendarStore window cache: instant day/week revisits, covering-window slicing, abort on cache restore, and snapshot/account invalidation.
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
    await new Promise((r) => setTimeout(r, 10));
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
    await new Promise((r) => setTimeout(r, 10));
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
    await new Promise((r) => setTimeout(r, 10));
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-02T00:00:00Z'),
      screen: 'journal',
    });
    assert.equal(store.eventsLoading.value, true);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(requestedRanges, ['2026-11-30..2026-12-06', '2026-12-02..2026-12-02']);

    // Revisiting day 2 after it was fetched is an exact cache hit (no new fetch, no loading).
    store.syncRoute({
      view: 'month',
      anchor: new Date('2026-12-03T00:00:00Z'),
      screen: 'journal',
    });
    await new Promise((r) => setTimeout(r, 10));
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
        (url) => parseRoute(url, new Map()),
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
      const secretEvent: Activity = {
        id: 'ev-secret-a',
        user_id: 'account-a',
        version: 1,
        created_at: '2026-12-10T09:00:00Z',
        updated_at: '2026-12-10T09:00:00Z',
        date: '2026-12-10',
        time: '09:00',
        title: 'Private A',
        points: 10,
        context: 'secret',
        description: 'secret',
      };
      router.go({
        view: 'month',
        anchor: calendarDate(2026, 11, 10),
        screen: 'event',
        eventId: 'ev-secret-a',
        event: secretEvent,
      });
      vi.advanceTimersByTime(400);
      router.go({ ...calendarFallback, modal: 'settings' });
      vi.advanceTimersByTime(400);
      router.back(calendarFallback);
      assert.equal(emitted.at(-1)?.event, undefined);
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

function sessionFixture(path = '/') {
  const account = { profile: makeProfile('a') };
  const url = new URL(path, 'https://daymerit.test');
  const env: SessionEnvironment = {
    getUrl: () => new URL(url),
    getHash: () => url.hash,
    replaceUrl: (href) => {
      url.href = new URL(href, url).href;
    },
    reloadPage: () => {},
    now: () => Date.parse('2026-12-05T00:00:00Z'),
  };
  const api: SessionApiDeps & CalendarApiDeps = {
    async getProfile() {
      return account.profile;
    },
    async updateProfile({ language, target }) {
      account.profile = {
        ...account.profile,
        ...(language ? { language } : {}),
        ...(target ? { target: { ...target, usesDefaultTarget: false } } : {}),
      };
      return account.profile;
    },
    async getAuthOptions() {
      return { telegram: false };
    },
    async inspectEmailChallenge() {
      throw Error('Unexpected challenge');
    },
    async logoutSession() {
      return { ok: true };
    },
    async getCalendarOverview({ month }) {
      return { changed: true, etag: null, data: { month, months: [month], days: [], snapshot: 1 } };
    },
    async getEventsPage() {
      throw Error('Unexpected page');
    },
    async getScoringGuide() {
      return { changed: false };
    },
    async getEventById({ id, expectedAccount }) {
      return makeEvent(id, '2025-02-01', expectedAccount);
    },
  };
  const calendar = createCalendarStore(api);
  const session = createSessionStore(calendar, api, env);
  return { account, api, calendar, session, env };
}

test('profile queue releases calendar latency and keeps later committed settings until a fresh read', async () => {
  const { account, api, session } = sessionFixture();
  await session.refresh();
  const started = deferred();
  const finish = deferred();
  const overview = api.getCalendarOverview;
  api.getCalendarOverview = async (params) => {
    started.resolve();
    await finish.promise;
    return overview(params);
  };
  const refresh = session.refresh();
  await started.promise;
  await session.saveProfile({ expectedAccount: 'a', language: 'fr' });
  await session.saveProfile({ expectedAccount: 'a', target: { period: 'day', points: 45 } });
  finish.resolve();
  await refresh;
  assert.equal(session.profile.peek()?.language, 'fr');
  assert.equal(session.profile.peek()?.target?.points, 45);
  assert.equal(getLanguage(), 'fr');
  account.profile = makeProfile('a', { language: 'de' });
  await session.refresh();
  assert.equal(session.profile.peek()?.language, 'de');
  assert.equal(getLanguage(), 'de');
});

test('switching accounts cancels an outstanding approval even without a parent signal', async () => {
  const { account, session } = sessionFixture();
  await session.refresh();
  const result = promptForApproval({ channel: 'password', account: 'a', salt: '0'.repeat(32) });
  const aborted = assert.rejects(result, { name: 'AbortError' });
  const prompt = pendingApproval.peek();
  assert.ok(prompt);
  account.profile = makeProfile('b');
  await session.refresh();
  assert.equal(pendingApproval.peek(), null);
  assert.equal(prompt.signal.aborted, true);
  await aborted;
});

test('profile operations serialize through failure and discard queued work on a changed account', async () => {
  const { account, api, session } = sessionFixture();
  await session.refresh();
  const gate = deferred();
  const updates: string[] = [];
  api.updateProfile = async ({ language }) => {
    updates.push(language ?? '');
    await gate.promise;
    if (language === 'fr') {
      throw Error('Save failed');
    }
    return makeProfile('a', { language: language ?? 'en' });
  };
  const first = session.saveProfile({ expectedAccount: 'a', language: 'fr' });
  const second = session.saveProfile({ expectedAccount: 'a', language: 'de' });
  assert.deepEqual(updates, ['fr']);
  gate.resolve();
  await assert.rejects(first, /Save failed/);
  await second;
  assert.equal(session.profile.peek()?.language, 'de');
  account.profile = makeProfile('b');
  const switched = session.refresh();
  const stale = session.saveProfile({ expectedAccount: 'a', language: 'es' });
  await assert.rejects(stale, { name: 'AbortError' });
  await switched;
  assert.equal(session.profile.peek()?.id, 'b');
  assert.deepEqual(updates, ['fr', 'de']);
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
    assert.equal(nav.route.peek().event?.user_id, 'a');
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
    assert.equal(nav.route.peek().event?.user_id, 'b');
    assert.equal(nav.navState.peek().previous?.event, undefined);
    assert.equal(calendar.eventsById.peek().get('same')?.user_id, 'b');
    await session.signOut();
    assert.equal(nav.route.peek().event, undefined);
    assert.equal(nav.navState.peek().previous, undefined);
    assert.equal(calendar.eventsById.peek().size, 0);
  } finally {
    unmount();
  }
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
    const route = parseRoute(new URL(path, 'https://daymerit.test'), new Map());
    assert.equal(formatRouteHref(route), path);
  }
  assert.equal(matchAppPath('/day/2023-02-29/review'), null);
  assert.equal(matchAppPath('/stats/all/2024-02-29'), null);
  assert.equal(
    parseRoute(new URL('https://daymerit.test/?screen=event&event=old'), new Map()).screen,
    'calendar',
  );
});
