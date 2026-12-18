import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import type { Profile } from '../src/client/api/account.js';
import type { Activity, ActivityPage, CalendarOverview } from '../src/client/api/calendar.js';
import { ApiError } from '../src/client/api/transport.js';
import type { Route } from '../src/client/calendar/model.js';
import { formatRouteHref } from '../src/client/calendar/route-url.js';
import { CalendarStore, type CalendarApiDeps } from '../src/client/stores/calendar-store.js';
import {
  NavigationStore,
  type NavigationEnvironment,
  type NavigationRouter,
  type NavigationTransition,
} from '../src/client/stores/navigation-store.js';
import {
  SessionStore,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../src/client/stores/session-store.js';
import { telegramWebhook } from '../src/server/http/telegram/webhook.js';
import type { ModelItem } from '../src/server/use-cases/bot/ai-types.js';
import {
  PostDeliveryError,
  processScoringMessage,
} from '../src/server/use-cases/bot/scoring-agent.js';
import type { BotService } from '../src/server/use-cases/bot/service.js';
import { buildSummarizeInput, compactTurnState } from '../src/server/use-cases/bot/state-budget.js';
import type { Guide } from '../src/shared/schemas.js';
import { cacheKey, isShellPage } from '../src/sw/shared/cache-policy.js';
import { database } from './database.js';
import { createMemoryRateLimits, returningTelegramUser } from './support.js';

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
    onEventResolved: () => {},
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

describe('R1: SW shell page recovery vs private cache exclusions', () => {
  test('isShellPage accepts canonical and HTML shell paths for private/recovery queries while cacheKey rejects them', () => {
    for (const rawUrl of [
      '/?oauth=consent-payload',
      '/?reset-sw=1',
      '/?email=challenge-token',
      '/?__dm_bust=12345',
      '/#email=challenge-token',
      '/index.html?oauth=consent-payload',
      '/connect?reset-sw=1',
      '/connect.html?__dm_bust=1',
      '/terms?email=tok',
      '/privacy.html?oauth=tok',
    ]) {
      const url = new URL(rawUrl, ORIGIN);
      assert.equal(isShellPage(url.pathname), true, `Expected shell page: ${rawUrl}`);
      assert.equal(cacheKey(url, true), null, `Navigation must not cache: ${rawUrl}`);
      assert.equal(cacheKey(url, false), null, `Asset fetch must not cache: ${rawUrl}`);
    }
  });

  test('isShellPage rejects update page, API, OAuth, MCP, webhook, unknown, and prototype paths', () => {
    for (const path of [
      '/sw-update.html',
      '/sw.js',
      '/app.js',
      '/api/profile',
      '/oauth/authorize',
      '/mcp',
      '/webhook',
      '/unknown',
      'toString',
      'constructor',
      '__proto__',
    ]) {
      assert.equal(isShellPage(path), false, `Expected non-shell path: ${path}`);
      if (path.startsWith('/') && path !== '/app.js') {
        assert.equal(cacheKey(new URL(path, ORIGIN), true), null, path);
        assert.equal(cacheKey(new URL(path, ORIGIN), false), null, path);
      }
    }
  });
});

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
      assert.equal(fx.session.connectionsOpen.value, false);

      // Enter Connect Guide from Account A Connections and finish enter transition.
      navigation.openConnectGuide();
      transitionRef.resolve?.();
      await Promise.resolve();
      assert.equal(navigation.route.value.screen, 'connect');

      // Leave Connect Guide: exit View Transition is now pending with guideReturnConnections = true.
      const skipsBeforeSwitch = skipCount;
      navigation.leaveConnectGuide();
      assert.equal(fx.session.connectionsOpen.value, false);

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
        fx.session.connectionsOpen.value,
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

describe('R4: compactTurnState idempotency across multi-round compaction', () => {
  test('compacting turn state twice across 3 rounds preserves ruleCount: 12 in turn state and summarize projection', () => {
    const twelveRules = Array.from({ length: 12 }, (_, index) => ({
      id: `rule-${index}`,
      title: `Rule ${index}`,
      unit: 'session',
      criteria: `Criteria ${index} ${'c'.repeat(120)}`,
      points: 2,
    }));
    const round1: ModelItem[] = [
      { role: 'user', content: 'Review guide and find events' },
      { type: 'function_call', call_id: 'rb-1', name: 'read_rubric', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'rb-1',
        output: JSON.stringify({ version: 3, notes: 'n'.repeat(2500), rules: twelveRules }),
      },
      { type: 'function_call', call_id: 'fe-2', name: 'find_events', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'fe-2',
        output: JSON.stringify({
          events: [
            {
              id: 'ev-2',
              date: '2026-12-08',
              time: '10:00',
              title: 'Event 2',
              points: 2,
              version: 1,
              context: 'x'.repeat(2500),
              description: 'y'.repeat(500),
            },
          ],
          limit: 20,
          nextCursor: null,
          snapshot: 1,
          partial: false,
          scanned: 1,
          searchedRange: { from: '2026-12-01', to: '2026-12-09' },
        }),
      },
    ];

    const afterPass1 = compactTurnState(round1, { targetBytes: 2000, maxBytes: 20_000 });
    const rbPass1 = afterPass1.find(
      (item) => item.type === 'function_call_output' && item.call_id === 'rb-1',
    );
    const decodedPass1 = JSON.parse(rbPass1?.output ?? '{}') as {
      version?: number;
      ruleCount?: number;
      compacted?: boolean;
    };
    assert.deepEqual(decodedPass1, { version: 3, ruleCount: 12, compacted: true });

    // Round 3 pushes another bulky output so compactTurnState runs a second time over rb-1.
    const round3: ModelItem[] = [
      ...afterPass1,
      { type: 'function_call', call_id: 'fe-3', name: 'find_events', arguments: '{}' },
      {
        type: 'function_call_output',
        call_id: 'fe-3',
        output: JSON.stringify({
          events: [
            {
              id: 'ev-3',
              date: '2026-12-09',
              time: '11:00',
              title: 'Event 3',
              points: 3,
              version: 1,
              context: 'z'.repeat(2500),
              description: '',
            },
          ],
          limit: 20,
          nextCursor: null,
          snapshot: 1,
          partial: false,
          scanned: 1,
          searchedRange: { from: '2026-12-01', to: '2026-12-09' },
        }),
      },
    ];

    const afterPass2 = compactTurnState(round3, { targetBytes: 2000, maxBytes: 20_000 });
    const rbPass2 = afterPass2.find(
      (item) => item.type === 'function_call_output' && item.call_id === 'rb-1',
    );
    const decodedPass2 = JSON.parse(rbPass2?.output ?? '{}') as {
      version?: number;
      ruleCount?: number;
      compacted?: boolean;
    };
    assert.deepEqual(decodedPass2, { version: 3, ruleCount: 12, compacted: true });

    const summaryPayload = JSON.parse(
      buildSummarizeInput('Prior thread memory.', afterPass2, 'Finished review.'),
    ) as {
      current: { name?: string; version?: number; ruleCount?: number; ruleIds?: unknown }[];
    };
    const rubricSummary = summaryPayload.current.find((entry) => entry.name === 'read_rubric');
    assert.equal(rubricSummary?.version, 3);
    assert.equal(rubricSummary?.ruleCount, 12);
    assert.equal('ruleIds' in (rubricSummary ?? {}), false);
  });
});

describe('PostDeliveryError when delivered-state write fails after send', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  test('processScoringMessage wraps delivered saveState failure in PostDeliveryError after send succeeds', async () => {
    let sentReplies = 0;
    const bot: BotService = {
      openTurn: async () => ({
        turn: {
          id: 'telegram-7001',
          state: [],
          delivered: 0,
          memory_saved: 0,
        },
        threads: [],
        recent: [],
        rubric: { notes: '', rules: [], version: 1 },
      }),
      routeTurn: async () => ({
        thread: { id: 'telegram-7001', language: 'English', summary: null },
        history: [],
      }),
      saveSummary: async () => {},
      saveState: async (payload) => {
        if (payload.delivered) {
          throw new Error('D1 failed while persisting delivered=1');
        }
      },
      runTool: async () => ({}),
    };

    await assert.rejects(
      processScoringMessage({
        turnId: `telegram-${7001}`,
        chatId: 123,
        text: 'Hello',
        bot,
        ai: {
          route: async () => ({ inScope: true, threadId: null, language: 'English' }),
          respond: async () => ({
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Delivered once.' }],
              },
            ],
          }),
          summarize: async () => 'Summary',
        },
        send: async () => {
          sentReplies += 1;
        },
      }),
      (err) => err instanceof PostDeliveryError && /persisting delivered=1/.test(err.message),
    );
    assert.equal(sentReplies, 1);
  });

  test('telegramWebhook skips contradicting requestFailed on attempt 3 when delivered=1 state write fails after sendMessage', async () => {
    const { DB, sqlite } = database();
    cleanups.push(() => sqlite.close());

    sqlite
      .prepare(
        "INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at) VALUES(?,'processing',2,0,0)",
      )
      .run(7002);

    let replySent = false;
    let failedDeliveredSaves = 0;
    const flakyDb: D1Database = {
      ...DB,
      batch: DB.batch.bind(DB),
      exec: DB.exec.bind(DB),
      withSession: DB.withSession.bind(DB),
      dump: DB.dump.bind(DB),
      prepare(query: string) {
        if (
          replySent &&
          failedDeliveredSaves < 2 &&
          query.toLowerCase().includes('update "bot_turns"')
        ) {
          failedDeliveredSaves++;
          throw new Error('Simulated D1 outage on delivered=1 write');
        }
        return DB.prepare(query);
      },
    };

    const env = {
      DB: flakyDb,
      ...createMemoryRateLimits().bindings,
      TELEGRAM_WEBHOOK_SECRET: 'closing-secret'.repeat(3),
      TELEGRAM_BOT_TOKEN: 'test-token',
      XAI_API_KEY: 'test-key',
      ASSETS: { fetch: () => new Response('asset') },
    };

    const sentMessages: string[] = [];
    await returningTelegramUser(env, '702');
    const response = await telegramWebhook(
      new Request('https://daymerit.test/webhook', {
        method: 'POST',
        headers: {
          'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          update_id: 7002,
          message: {
            message_id: 1,
            date: 1_700_000_000,
            from: { id: 702, is_bot: false, first_name: 'Closing', language_code: 'en' },
            chat: { id: 702, type: 'private', first_name: 'Closing' },
            text: 'Log a walk',
          },
        }),
      }),
      env,
      {
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (href.startsWith('https://api.x.ai/')) {
            const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
              instructions?: string;
            };
            const text = body.instructions?.includes('scope and conversation router')
              ? JSON.stringify({ inScope: true, threadId: null, language: 'English' })
              : JSON.stringify({
                  reply: 'Already delivered answer.',
                  claimedChanges: [],
                  destinations: [],
                });
            return Response.json({
              status: 'completed',
              output: [
                {
                  type: 'message',
                  role: 'assistant',
                  content: [{ type: 'output_text', text }],
                },
              ],
            });
          }
          if (href.endsWith('/sendMessage') && typeof init?.body === 'string') {
            sentMessages.push(init.body);
            if (init.body.includes('Already delivered answer.')) {
              replySent = true;
            }
          }
          return Response.json({ ok: true, result: { message_id: 77 } });
        },
      },
    );

    assert.equal(failedDeliveredSaves, 2);
    assert.equal(response.status, 200);
    assert.equal(sentMessages.length, 1, 'Must not send requestFailed after real reply was sent');
    assert.ok(sentMessages[0]?.includes('Already delivered answer.'));
    assert.equal(
      sqlite.prepare('SELECT status,attempts FROM telegram_deliveries WHERE update_id=7002').get()
        ?.status,
      'failed',
    );
  });
});
