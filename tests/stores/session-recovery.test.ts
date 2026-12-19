import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import type { Profile } from '../../src/client/api/account.js';
import type { Activity, ActivityPage, CalendarOverview } from '../../src/client/api/calendar.js';
import { ApiError } from '../../src/client/api/transport.js';
import type { Route } from '../../src/client/calendar/model.js';
import { formatRouteHref } from '../../src/client/calendar/route-url.js';
import { CalendarStore, type CalendarApiDeps } from '../../src/client/stores/calendar-store.js';
import {
  NavigationStore,
  type NavigationEnvironment,
  type NavigationRouter,
  type NavigationTransition,
} from '../../src/client/stores/navigation-store.js';
import {
  SessionStore,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../../src/client/stores/session-store.js';
import type { Guide } from '../../src/shared/schemas.js';

const ORIGIN = 'https://daymerit.test';

function makeProfile(id: string, email: string): Profile {
  return {
    id,
    language: 'en',
    time_zone: 'UTC',
    created_at: '2026-12-01T00:00:00Z',
    email,
    emailVerified: true,
    telegram: null,
    whatsapp: { implemented: false, linked: false },
  };
}

function makeOverview(month: string, snapshot: number): CalendarOverview {
  return {
    month,
    days: [{ date: `${month}-08`, points: 5, count: 1 }],
    months: [month],
    snapshot,
  };
}

function makeGuide(version = 1): Guide {
  return { notes: 'Guide notes', rules: [], version };
}

function makeActivity(id: string, userId: string): Activity {
  return {
    id,
    date: '2026-12-08',
    time: '10:00',
    title: 'Walk',
    points: 5,
    context: '',
    description: '',
    version: 1,
    user_id: userId,
    created_at: '2026-12-08T10:00:00Z',
    updated_at: '2026-12-08T10:00:00Z',
  };
}

interface FakeClientFixture {
  calendar: CalendarStore;
  session: SessionStore;
  getUrl: () => URL;
  setUrl: (href: string) => void;
  setHash: (hash: string) => void;
  advanceNow: (ms: number) => void;
}

function createClientFixture(
  overrides: {
    url?: string;
    hash?: string;
    api?: Partial<SessionApiDeps>;
    calendarApi?: Partial<CalendarApiDeps>;
  } = {},
): FakeClientFixture {
  let currentUrl = new URL(overrides.url ?? `${ORIGIN}/?month=2026-12`);
  let currentHash = overrides.hash ?? '';
  let nowMs = Date.parse('2026-12-09T12:00:00Z');

  const defaultCalendarApi: CalendarApiDeps = {
    getCalendarOverview: async ({ month }) => ({
      changed: true,
      data: makeOverview(month, 1),
      etag: `"${month}-1"`,
    }),
    getEventsPage: async () => ({
      changed: true,
      data: { events: [], nextCursor: null, snapshot: 1 } satisfies ActivityPage,
      etag: '"events-1"',
    }),
    getEventById: async () => null,
    ...overrides.calendarApi,
  };

  const defaultSessionApi: SessionApiDeps = {
    getProfile: async () => makeProfile('acct-a', 'a@example.test'),
    updateProfile: async () => makeProfile('acct-a', 'a@example.test'),
    getAuthOptions: async () => ({ telegram: true }),
    inspectEmailChallenge: async () => ({
      salt: 'salt-1',
      settingPassword: true,
      purpose: 'register',
      language: 'en',
    }),
    logoutSession: async () => ({ ok: true }),
    getScoringGuide: async () => ({
      changed: true,
      data: makeGuide(1),
      etag: '"guide-1"',
    }),
    ...overrides.api,
  };

  const env: SessionEnvironment = {
    getUrl: () => new URL(currentUrl.href),
    getHash: () => currentHash,
    replaceUrl: (href) => {
      currentUrl = new URL(href, ORIGIN);
    },
    reloadPage: () => {},
    now: () => nowMs,
  };

  const calendar = new CalendarStore(defaultCalendarApi);
  const session = new SessionStore(calendar, defaultSessionApi, env);
  calendar.connectSession({
    reloadSession: () => {
      void session.refresh();
    },
    setSyncError: session.setSyncError,
    isSessionBusy: () => session.isRefreshing(),
  });

  return {
    calendar,
    session,
    getUrl: () => new URL(currentUrl.href),
    setUrl: (href) => {
      currentUrl = new URL(href, ORIGIN);
    },
    setHash: (hash) => {
      currentHash = hash;
    },
    advanceNow: (ms) => {
      nowMs += ms;
    },
  };
}

describe('R2: SessionStore email bootstrap clearing and passive signed-out resilience', () => {
  test('clearEmailBootstrapToken keeps authSessionKey stable across passive focus return and allows immediate same-token re-entry', async () => {
    let inspectCalls = 0;
    const fx = createClientFixture({
      hash: '#email=tok-same',
      api: {
        getProfile: async () => {
          throw new ApiError('Sign in required.', 401);
        },
        inspectEmailChallenge: async ({ token }) => {
          inspectCalls += 1;
          assert.equal(token, 'tok-same');
          return { salt: 'salt-same', settingPassword: true, purpose: 'reset', language: 'en' };
        },
      },
    });

    await fx.session.refresh();
    assert.equal(fx.session.phase.value, 'signed_out');
    assert.equal(fx.session.authBootstrap.value?.token, 'tok-same');
    assert.equal(fx.session.authBootstrap.value?.mode, 'complete');
    const keyAfterOpen = fx.session.authSessionKey.value;
    assert.equal(inspectCalls, 1);

    // Leaving #email= clears bootstrap token without bumping authSessionKey.
    fx.setHash('');
    fx.session.clearEmailBootstrapToken();
    assert.equal(fx.session.authBootstrap.value?.token, null);
    assert.equal(fx.session.authSessionKey.value, keyAfterOpen);

    // Subsequent passive focus refresh stays signed out without wiping form scope.
    fx.advanceNow(5_000);
    await fx.session.refresh({ passive: true });
    assert.equal(fx.session.phase.value, 'signed_out');
    assert.equal(fx.session.authSessionKey.value, keyAfterOpen);

    // Immediately re-opening the exact same #email= token re-enters completion mode.
    fx.setHash('#email=tok-same');
    await fx.session.refresh();
    assert.equal(fx.session.phase.value, 'signed_out');
    assert.equal(fx.session.authBootstrap.value?.token, 'tok-same');
    assert.equal(fx.session.authBootstrap.value?.mode, 'complete');
    assert.equal(fx.session.authSessionKey.value, keyAfterOpen + 1);
    assert.equal(inspectCalls, 2);
  });

  test('immediate same-token re-entry works directly after clearEmailBootstrapToken with no intervening passive refresh', async () => {
    const fx = createClientFixture({
      hash: '#email=tok-direct',
      api: {
        getProfile: async () => {
          throw new ApiError('Sign in required.', 401);
        },
      },
    });

    await fx.session.refresh();
    const initialKey = fx.session.authSessionKey.value;
    fx.setHash('');
    fx.session.clearEmailBootstrapToken();
    assert.equal(fx.session.authSessionKey.value, initialKey);

    fx.setHash('#email=tok-direct');
    await fx.session.refresh();
    assert.equal(fx.session.authBootstrap.value?.token, 'tok-direct');
    assert.equal(fx.session.authBootstrap.value?.mode, 'complete');
    assert.equal(fx.session.authSessionKey.value, initialKey + 1);
  });

  test('passive focus offline and 5xx errors preserve signed-out form scope while explicit refresh enters error phase', async () => {
    let profileMode: 'unauth' | 'offline' | '503' = 'unauth';
    const fx = createClientFixture({
      api: {
        getProfile: async () => {
          if (profileMode === 'offline') {
            throw new Error('Network offline');
          }
          if (profileMode === '503') {
            throw new ApiError('Service unavailable', 503);
          }
          throw new ApiError('Sign in required.', 401);
        },
      },
    });

    await fx.session.refresh();
    assert.equal(fx.session.phase.value, 'signed_out');
    const signedOutKey = fx.session.authSessionKey.value;

    profileMode = 'offline';
    await fx.session.refresh({ passive: true });
    assert.equal(fx.session.phase.value, 'signed_out');
    assert.equal(fx.session.authSessionKey.value, signedOutKey);
    assert.equal(fx.session.authBootstrap.value?.telegramAvailable, true);

    profileMode = '503';
    await fx.session.refresh({ passive: true });
    assert.equal(fx.session.phase.value, 'signed_out');
    assert.equal(fx.session.authSessionKey.value, signedOutKey);
    assert.equal(fx.session.authBootstrap.value?.telegramAvailable, true);

    // Explicit (non-passive) refresh still surfaces the error phase.
    await fx.session.refresh({ passive: false });
    assert.equal(fx.session.phase.value, 'error');
  });

  test('CalendarChanged on attempt 0 followed by AccountChanged on attempt 1 clears previous account state', async () => {
    const profileA = makeProfile('acct-a', 'a@example.test');
    const profileB = makeProfile('acct-b', 'b@example.test');
    let phase: 'boot' | 'race' = 'boot';
    let raceProfileCalls = 0;

    const fx = createClientFixture({
      url: `${ORIGIN}/day/2026-12-08/review`,
      api: {
        getProfile: async () => {
          if (phase === 'boot') {
            return profileA;
          }
          raceProfileCalls += 1;
          return raceProfileCalls === 1 ? profileA : profileB;
        },
      },
      calendarApi: {
        getCalendarOverview: async ({ month }) => ({
          changed: true,
          data: makeOverview(month, phase === 'boot' ? 1 : 2),
          etag: `"${month}-${phase === 'boot' ? 1 : 2}"`,
        }),
        getEventsPage: async () => ({
          changed: true,
          data: {
            events: [makeActivity('ev-a', 'acct-a')],
            nextCursor: null,
            snapshot: phase === 'boot' ? 1 : 3,
          },
          etag: `"events-${phase === 'boot' ? 1 : 3}"`,
        }),
      },
    });

    await fx.session.refresh();
    assert.equal(fx.session.phase.value, 'authenticated');
    assert.equal(fx.session.profile.value?.id, 'acct-a');
    fx.session.setSettingsOpen(true);

    phase = 'race';
    await fx.session.refresh();
    assert.equal(raceProfileCalls, 2);
    assert.equal(fx.session.phase.value, 'error');
    assert.equal(fx.session.profile.value, null);
    assert.equal(fx.session.settingsOpen.value, false);
    assert.equal(fx.calendar.overviewDays.value.length, 0);
  });
});

describe('R3: NavigationStore direct account switch during leaveConnectGuide transition', () => {
  test('batched direct Account A to Account B switch cancels transition and does not reopen Settings on Account B', async () => {
    const profileA = makeProfile('acct-a', 'a@example.test');
    const profileB = makeProfile('acct-b', 'b@example.test');
    let activeProfile = profileA;

    const fx = createClientFixture({
      url: `${ORIGIN}/?month=2026-12`,
      api: {
        getProfile: async () => activeProfile,
        getScoringGuide: async () => ({
          changed: true,
          data: makeGuide(activeProfile.id === 'acct-a' ? 1 : 2),
          etag: `"guide-${activeProfile.id}"`,
        }),
      },
      calendarApi: {
        getCalendarOverview: async ({ month }) => ({
          changed: true,
          data: makeOverview(month, activeProfile.id === 'acct-a' ? 1 : 2),
          etag: `"${activeProfile.id}-${month}"`,
        }),
      },
    });

    const historyStack: Route[] = [];
    let onRouteChange: ((route: Route) => void) | null = null;
    const transitionRef: { resolve: (() => void) | null } = { resolve: null };
    let skipCount = 0;

    const navEnv: NavigationEnvironment = {
      getUrl: fx.getUrl,
      prefersReducedMotion: () => false,
      startViewTransition: (callback): NavigationTransition => {
        callback();
        const finished = new Promise<void>((resolve) => {
          transitionRef.resolve = resolve;
        });
        return {
          finished,
          skipTransition: () => {
            skipCount += 1;
            transitionRef.resolve?.();
          },
        };
      },
      createRouter: (_parse, format, onRoute): NavigationRouter => {
        onRouteChange = onRoute;
        return {
          go: (nextRoute) => {
            historyStack.push(nextRoute);
            fx.setUrl(format(nextRoute));
            onRouteChange?.(nextRoute);
          },
          back: (fallback) => {
            historyStack.pop();
            const target = historyStack.at(-1) ?? fallback;
            fx.setUrl(format(target));
            onRouteChange?.(target);
          },
          destroy: () => {
            onRouteChange = null;
          },
        };
      },
    };

    const navigation = new NavigationStore(fx.session, fx.calendar, navEnv);
    const unmount = navigation.mount();
    try {
      await fx.session.refresh();
      assert.equal(fx.session.accountId.value, 'acct-a');
      assert.equal(navigation.activeModal.value === 'connections', false);

      // Enter Connect Guide from Account A Connections and finish enter transition.
      navigation.openConnectGuide();
      transitionRef.resolve?.();
      await Promise.resolve();
      assert.equal(navigation.route.value.screen, 'connect');

      // Leave Connect Guide: exit View Transition is now pending with guideReturnConnections = true.
      const skipsBeforeSwitch = skipCount;
      navigation.leaveConnectGuide();
      assert.equal(
        navigation.activeModal.value,
        'connections',
        'The router already restored Connections during the transition',
      );

      // Directly switch to Account B in a real @preact/signals batch while transition is still pending.
      activeProfile = profileB;
      fx.setUrl(
        formatRouteHref({
          view: 'month',
          anchor: new Date('2026-12-01T00:00:00Z'),
          screen: 'calendar',
        }),
      );
      await fx.session.refresh({ passive: true });
      await Promise.resolve();

      assert.equal(fx.session.accountId.value, 'acct-b');
      assert.equal(
        navigation.activeModal.value === 'connections',
        false,
        'Account A guideReturnConnections must not open Account B Connections',
      );
      assert.ok(
        skipCount > skipsBeforeSwitch,
        'In-flight transition must be cancelled on account switch',
      );
    } finally {
      unmount();
    }
  });
});
