import assert from 'node:assert/strict';
import { pendingApproval, accountApprovals } from '../../src/client/api/approval.js';
import { describe, test } from 'vitest';
import { ApiError, type Profile } from '../../src/client/api/index.js';
import {
  createCalendarStore,
  createSessionStore,
  type CalendarApiDeps,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../../src/client/stores/index.js';
import { getLanguage } from '../../src/client/i18n/register.js';

import { makeProfile, deferred, sessionFixture } from '../helpers/client.js';
describe('client API transport and Preact signal stores', () => {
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
});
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
  const result = accountApprovals.prompt({
    channel: 'password',
    account: 'a',
    salt: '0'.repeat(32),
  });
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
