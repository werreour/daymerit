import { test, expect, type Route } from '@playwright/test';
import { encodeEventCursor } from '../../src/shared/calendar-api.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';

const accountHeader = ACCOUNT_PRECONDITION_HEADER.toLowerCase();

async function rejectMismatchedAccount(route: Route, currentId: string): Promise<boolean> {
  const expected = route.request().headers()[accountHeader];
  if (expected !== undefined && expected !== currentId) {
    await route.fulfill({
      status: 409,
      json: { error: 'Calendar changed. Refresh and try again.' },
    });
    return true;
  }
  return false;
}

const profile = {
  id: '123',
  language: 'en',
  time_zone: 'UTC',
  created_at: '2026-12-01',
  email: 'unverified@example.test',
  emailVerified: false,
  telegram: { id: '123' },
  whatsapp: { implemented: false, linked: false },
};

test('OAuth verification errors stay visible above the authenticated calendar', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/profile', (route) => route.fulfill({ json: profile }));
  const oauth = encodeURIComponent(JSON.stringify({ client_id: 'test-client' }));
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-dialog')).toBeVisible();
  await expect(page.locator('#oauth-error')).toHaveText('Verify your email before continuing.');
  await expect(page.locator('#oauth-approve')).toBeDisabled();
  await expect(page.locator('#connection-state')).toBeHidden();
  await page.locator('#oauth-deny').click();
  await expect(page.locator('#calendar-widget')).toBeVisible();
});

test('offline background refresh preserves the calendar and recovers in place', async ({
  page,
  context,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-widget')).toBeVisible();
  const before = await page.locator('#calendar-widget').boundingBox();
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#sync-status')).toBeVisible();
  await expect(page.locator('#connection-state')).toBeHidden();
  await expect(page.locator('#calendar-widget')).toBeVisible();
  await context.setOffline(false);
  await page.locator('#retry-sync').click();
  await expect(page.locator('#sync-status')).toBeHidden();
  const after = await page.locator('#calendar-widget').boundingBox();
  expect(after?.width).toBe(before?.width);
  expect(after?.x).toBe(before?.x);
});

test('one snapshot conflict retries pagination without showing the sign-in card', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  let firstPages = 0;
  let laterPages = 0;
  let currentSnapshot = 1;
  const page1Events = Array.from({ length: 50 }, (_, index) => ({
    id: `page-${String(index).padStart(2, '0')}`,
    user_id: '123',
    date: '2026-12-07',
    time: '10:00',
    title: `Snapshot ${currentSnapshot} activity ${index}`,
    points: 1,
    context: '',
    description: '',
    version: 1,
    created_at: '2026-12-07',
    updated_at: '2026-12-07',
  }));
  const page1Cursor = encodeEventCursor({ date: '2026-12-07', time: '10:00', id: 'page-49' });

  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: {
        month: '2026-12',
        days: [{ date: '2026-12-07', points: 50, count: 50 }],
        months: ['2026-12'],
        snapshot: currentSnapshot,
      },
    }),
  );
  await page.route('**/api/events**', async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    if (cursor === page1Cursor) {
      laterPages++;
      currentSnapshot = 2;
      await route.fulfill({ status: 409, json: { error: 'Calendar changed.' } });
      return;
    }
    firstPages++;
    await route.fulfill({
      json: {
        events: page1Events.map((item, idx) => ({
          ...item,
          title: `Snapshot ${currentSnapshot} activity ${idx}`,
        })),
        snapshot: currentSnapshot,
        nextCursor: currentSnapshot === 1 ? page1Cursor : null,
      },
    });
  });
  await page.goto('/?month=2026-12&screen=period');
  await expect(page.locator('#calendar-widget')).toBeVisible();
  await expect(page.locator('.event-row')).toHaveCount(50);
  await expect(page.locator('.event-row').first()).toContainText('Snapshot 1 activity 0');

  // Scroll the side panel to trigger lazy page 2, which conflicts (409) and cleanly reloads snapshot 2.
  await page.locator('#side-panel').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect(page.locator('.event-row').first()).toContainText('Snapshot 2 activity 0');
  await expect(page.locator('#connection-state')).toBeHidden();
  await expect(page.locator('#sync-status')).toBeHidden();
  expect(firstPages).toBe(2);
  expect(laterPages).toBe(1);
});

test.describe('account timezone and midnight', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  test('today uses the account timezone and advances after midnight without a reload', async ({
    page,
  }) => {
    await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
    await page.clock.setFixedTime(new Date('2026-12-08T07:59:00Z'));
    await page.route('**/api/profile', (route) =>
      route.fulfill({ json: { ...profile, email: null, time_zone: 'America/Los_Angeles' } }),
    );
    await page.goto('/?month=2026-12');
    await expect(page.locator('[data-date="2026-12-07"]')).toHaveAttribute('aria-current', 'date');
    await page.clock.setFixedTime(new Date('2026-12-08T08:01:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('[data-date="2026-12-08"]')).toHaveAttribute('aria-current', 'date');
    await expect(page.locator('[data-date="2026-12-07"]')).not.toHaveAttribute('aria-current');
  });
});

test('explicit deep links survive refresh when the current month has no entries', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.clock.setFixedTime(new Date('2027-02-15T12:00:00Z'));

  // Bare root with no explicit route still jumps to the latest month that has data.
  await page.goto('/');
  await expect(page.locator('#range')).toHaveText('December');
  await expect(page.locator('#range-year')).toHaveText('2026');

  // An explicit empty month survives both initial load and refresh.
  await page.goto('/?month=2027-01');
  await expect(page.locator('#range')).toHaveText('January');
  await expect(page.locator('#range-year')).toHaveText('2027');
  await page.reload();
  await expect(page).toHaveURL(/month=2027-01/);
  await expect(page.locator('#range')).toHaveText('January');
  await expect(page.locator('#range-year')).toHaveText('2027');

  // An explicit empty date URL also survives refresh.
  await page.goto('/?date=2027-01-01');
  await expect(page.locator('#range')).toHaveText('January');
  await page.reload();
  await expect(page).toHaveURL(/date=2027-01-01/);
  await expect(page.locator('#range')).toHaveText('January');

  // Scoring guide deep links (with or without month) survive refresh without jumping to December.
  await page.goto('/?screen=rubric&month=2027-01');
  await expect(page.locator('.rubric-notes')).toBeVisible();
  await expect(page.locator('#range')).toHaveText('January');
  await page.reload();
  await expect(page).toHaveURL(/screen=rubric/);
  await expect(page.locator('.rubric-notes')).toBeVisible();
  await expect(page.locator('#range')).toHaveText('January');

  await page.goto('/?screen=rubric');
  await expect(page.locator('.rubric-notes')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/screen=rubric/);
  await expect(page.locator('.rubric-notes')).toBeVisible();
  await expect(page.locator('#range')).toHaveText('February');

  // Connect guide deep links survive refresh as well.
  await page.goto('/?screen=connect&agent=claude');
  await expect(page.getByRole('heading', { name: 'Connect your assistant' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Claude', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.reload();
  await expect(page).toHaveURL(/screen=connect&agent=claude/);
  await expect(page.getByRole('tab', { name: 'Claude', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('delayed refresh from a previous account does not commit data, language, or timezone after switching accounts', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-08T07:59:00Z'));

  const accountAProfile = {
    ...profile,
    id: 'user-a',
    language: 'de',
    time_zone: 'Asia/Tokyo',
    email: 'a@example.test',
    emailVerified: true,
  };
  const accountBProfile = {
    ...profile,
    id: 'user-b',
    language: 'en',
    time_zone: 'America/Los_Angeles',
    email: 'b@example.test',
    emailVerified: true,
  };
  const accountAEvent = {
    id: 'evt-a',
    user_id: 'user-a',
    date: '2026-12-05',
    time: '09:00',
    title: 'Account A secret',
    points: 5,
    context: '',
    description: '',
    version: 1,
    created_at: '2026-12-05',
    updated_at: '2026-12-05',
  };
  const accountBEvent = {
    id: 'evt-b',
    user_id: 'user-b',
    date: '2026-12-06',
    time: '11:00',
    title: 'Account B activity',
    points: 3,
    context: '',
    description: '',
    version: 1,
    created_at: '2026-12-06',
    updated_at: '2026-12-06',
  };

  let activeAccount: 'a' | 'b' = 'a';
  let delayNextProfile = false;
  let releaseDelayedProfile!: () => void;
  const delayedProfileReached = new Promise<void>((resolve) => {
    let settled = false;
    releaseDelayedProfile = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
  });
  let finishDelayedProfile!: () => void;
  const allowDelayedProfile = new Promise<void>((resolve) => {
    finishDelayedProfile = resolve;
  });

  await page.route('**/api/calendar**', async (route) => {
    const rejected = await rejectMismatchedAccount(
      route,
      activeAccount === 'a' ? accountAProfile.id : accountBProfile.id,
    );
    if (rejected) {
      return;
    }
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    const event = activeAccount === 'a' ? accountAEvent : accountBEvent;
    await route.fulfill({
      json: {
        month,
        days: [{ date: event.date, points: event.points, count: 1 }],
        months: ['2026-12'],
        snapshot: 1,
      },
    });
  });
  await page.route('**/api/events**', async (route) => {
    const rejected = await rejectMismatchedAccount(
      route,
      activeAccount === 'a' ? accountAProfile.id : accountBProfile.id,
    );
    if (rejected) {
      return;
    }
    const events = activeAccount === 'a' ? [accountAEvent] : [accountBEvent];
    await route.fulfill({ json: { events, snapshot: 1, nextCursor: null } });
  });
  await page.route('**/api/profile', async (route) => {
    const rejected = await rejectMismatchedAccount(
      route,
      activeAccount === 'a' ? accountAProfile.id : accountBProfile.id,
    );
    if (rejected) {
      return;
    }
    if (delayNextProfile) {
      delayNextProfile = false;
      releaseDelayedProfile();
      await allowDelayedProfile;
      await route.fulfill({ json: accountAProfile }).catch(() => {});
      return;
    }
    await route.fulfill({ json: activeAccount === 'a' ? accountAProfile : accountBProfile });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(
      route,
      activeAccount === 'a' ? accountAProfile.id : accountBProfile.id,
    );
    if (rejected) {
      return;
    }
    await route.fulfill({
      json: {
        notes: activeAccount === 'a' ? 'Account A guide' : 'Account B guide',
        rules: [],
        version: 1,
        updatedAt: '2026-12-08',
      },
    });
  });
  await page.route('**/api/auth/email/inspect', (route) =>
    route.fulfill({
      json: {
        purpose: 'verify',
        settingPassword: false,
        salt: '00112233445566778899aabbccddeeff',
        language: 'en',
      },
    }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
  await page.route('**/api/auth/email/complete', (route) =>
    route.fulfill({ json: { status: 'approved' } }),
  );

  await page.goto('/?month=2026-12');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('[data-date="2026-12-08"]')).toHaveAttribute('aria-current', 'date');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveText('+5');

  // Start a passive refresh for Account A and hold its /api/profile response in flight.
  delayNextProfile = true;
  await page.clock.setFixedTime(new Date('2026-12-08T07:59:02Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await delayedProfileReached;

  // Switch accounts in-page via an email verification link while Account A's refresh is still pending.
  activeAccount = 'b';
  await page.evaluate(() => {
    location.hash = `#email=${'b'.repeat(43)}`;
  });
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await page.locator('#auth-password').fill('account-b-password-123');
  await page.getByRole('button', { name: 'Verify your email', exact: true }).click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('[data-date="2026-12-07"]')).toHaveAttribute('aria-current', 'date');
  await expect(page.locator('[data-date="2026-12-06"] .date-points')).toHaveText('+3');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveCount(0);

  // Release Account A's stale delayed response and verify it commits nothing.
  finishDelayedProfile();
  await page.waitForTimeout(100);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await page.evaluate(() => localStorage.getItem('ritm-language'))).toBe('en');
  await expect(page.locator('[data-date="2026-12-07"]')).toHaveAttribute('aria-current', 'date');
  await expect(page.locator('[data-date="2026-12-08"]')).not.toHaveAttribute('aria-current');
  await expect(page.locator('[data-date="2026-12-06"] .date-points')).toHaveText('+3');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveCount(0);
});

test('sign-out cancels an in-flight refresh before it can write previous-account language', async ({
  page,
}) => {
  const accountAProfile = {
    ...profile,
    id: 'user-a',
    language: 'en',
    time_zone: 'UTC',
    email: 'a@example.test',
    emailVerified: true,
  };
  let signedOut = false;
  let holdProfile = false;
  let markProfileHeld!: () => void;
  const profileHeld = new Promise<void>((resolve) => {
    markProfileHeld = resolve;
  });
  let releaseProfile!: () => void;
  const allowProfile = new Promise<void>((resolve) => {
    releaseProfile = resolve;
  });
  let markLogoutStarted!: () => void;
  const logoutStarted = new Promise<void>((resolve) => {
    markLogoutStarted = resolve;
  });
  let releaseLogout!: () => void;
  const allowLogout = new Promise<void>((resolve) => {
    releaseLogout = resolve;
  });

  await page.addInitScript((id: string) => {
    localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify([id]));
  }, accountAProfile.id);
  await page.route('**/api/calendar**', async (route) => {
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    await route.fulfill({ json: { month, days: [], months: [], snapshot: 1 } });
  });
  await page.route('**/api/events**', async (route) => {
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } });
  });
  await page.route('**/api/profile', async (route) => {
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    if (holdProfile) {
      holdProfile = false;
      markProfileHeld();
      await allowProfile;
      await route.fulfill({ json: { ...accountAProfile, language: 'de' } }).catch(() => {});
      return;
    }
    await route.fulfill({ json: accountAProfile });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });
  await page.route('**/api/oauth/connections', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { connections: [], nextCursor: null } });
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
  await page.route('**/api/auth/logout', async (route) => {
    signedOut = true;
    markLogoutStarted();
    await allowLogout;
    await route.fulfill({ json: { ok: true } });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  // Trigger a focus refresh whose response wants to switch language to German.
  holdProfile = true;
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await profileHeld;

  // Click Sign out while the refresh is still pending.
  await page.locator('#settings-trigger').click();
  await page.locator('#sign-out').click();
  await logoutStarted;

  // Release the stale refresh response before logout reloads the page.
  releaseProfile();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => localStorage.getItem('ritm-language'))).not.toBe('de');

  releaseLogout();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('mid-flight account change between profile and calendar retries cleanly without mixing data', async ({
  page,
}) => {
  const accountAProfile = { ...profile, id: 'user-a', language: 'en', time_zone: 'UTC' };
  const accountBProfile = { ...profile, id: 'user-b', language: 'fr', time_zone: 'UTC' };
  const accountAEvent = {
    id: 'evt-a',
    user_id: 'user-a',
    date: '2026-12-05',
    time: '09:00',
    title: 'Account A event',
    points: 5,
    context: '',
    description: '',
    version: 1,
    created_at: '2026-12-05',
    updated_at: '2026-12-05',
  };
  const accountBEvent = {
    id: 'evt-b',
    user_id: 'user-b',
    date: '2026-12-06',
    time: '12:00',
    title: 'Account B event',
    points: 9,
    context: '',
    description: '',
    version: 1,
    created_at: '2026-12-06',
    updated_at: '2026-12-06',
  };

  let phase: 'a' | 'switching' | 'b' = 'a';
  await page.route('**/api/profile', (route) => {
    if (phase === 'switching') {
      // Profile still resolves Account A, then session switches to Account B before /api/calendar.
      phase = 'b';
      return route.fulfill({ json: accountAProfile });
    }
    return route.fulfill({ json: phase === 'a' ? accountAProfile : accountBProfile });
  });
  await page.route('**/api/calendar**', (route) => {
    const expected = route.request().headers()[accountHeader];
    const currentId = phase === 'a' ? 'user-a' : 'user-b';
    if (expected && expected !== currentId) {
      return route.fulfill({
        status: 409,
        json: { error: 'Calendar changed. Refresh and try again.' },
      });
    }
    if (phase === 'a') {
      return route.fulfill({
        headers: { ETag: '"cal-a"' },
        json: {
          month: '2026-12',
          days: [{ date: accountAEvent.date, points: accountAEvent.points, count: 1 }],
          months: ['2026-12'],
          snapshot: 1,
        },
      });
    }
    return route.fulfill({
      headers: { ETag: '"cal-b"' },
      json: {
        month: '2026-12',
        days: [{ date: accountBEvent.date, points: accountBEvent.points, count: 1 }],
        months: ['2026-12'],
        snapshot: 2,
      },
    });
  });
  await page.route('**/api/events**', (route) => {
    const expected = route.request().headers()[accountHeader];
    const currentId = phase === 'a' ? 'user-a' : 'user-b';
    if (expected && expected !== currentId) {
      return route.fulfill({
        status: 409,
        json: { error: 'Calendar changed. Refresh and try again.' },
      });
    }
    return route.fulfill({
      json: {
        events: phase === 'a' ? [accountAEvent] : [accountBEvent],
        snapshot: phase === 'a' ? 1 : 2,
        nextCursor: null,
      },
    });
  });
  await page.route('**/api/rubric', (route) => {
    const expected = route.request().headers()[accountHeader];
    const currentId = phase === 'a' ? 'user-a' : 'user-b';
    if (expected && expected !== currentId) {
      return route.fulfill({
        status: 409,
        json: { error: 'Calendar changed. Refresh and try again.' },
      });
    }
    return route.fulfill({
      headers: { ETag: phase === 'a' ? '"guide-a"' : '"guide-b"' },
      json: {
        notes: phase === 'a' ? 'Guide A' : 'Guide B',
        rules: [],
        version: 1,
        updatedAt: '2026-12-08',
      },
    });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveText('+5');

  phase = 'switching';
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('[data-date="2026-12-06"] .date-points')).toHaveText('+9');
  await expect(page.locator('[data-date="2026-12-05"] .date-points')).toHaveCount(0);
});

test('account switch cancels pending OAuth approval and ignores its stale redirect', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  let accountId = '123';
  let approvalAccount: string | undefined;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let releaseApproval!: () => void;
  const released = new Promise<void>((resolve) => {
    releaseApproval = resolve;
  });
  let markFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  let aborted = false;
  page.on('requestfailed', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/oauth/consent')) {
      aborted = true;
    }
  });
  await page.route('**/api/profile', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountId);
    if (rejected) {
      return;
    }
    await route.fulfill({
      json: {
        ...profile,
        id: accountId,
        email: `${accountId}@example.test`,
        emailVerified: true,
      },
    });
  });
  await page.route('**/api/calendar**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountId);
    if (rejected) {
      return;
    }
    await route.fulfill({
      json: {
        month: '2026-12',
        days: [],
        months: [],
        snapshot: 1,
      },
    });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountId);
    if (rejected) {
      return;
    }
    await route.fulfill({
      json: {
        notes: '',
        rules: [],
        version: 1,
        updatedAt: '2026-12-08',
      },
    });
  });
  await page.route('**/api/oauth/consent**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountId);
    if (rejected) {
      return;
    }
    if (route.request().method() === 'GET') {
      await route.fulfill({
        json: {
          name: 'Test assistant',
          returnHost: 'assistant.example',
          scope: 'calendar:read',
        },
      });
      return;
    }
    approvalAccount = route.request().headers()[accountHeader];
    markStarted();
    await released;
    try {
      await route.fulfill({ json: { redirect: 'http://127.0.0.1:8770/stale-oauth-redirect' } });
    } catch {
      // A switched account aborts this request before the stale approval can finish.
    } finally {
      markFinished();
    }
  });
  const oauth = encodeURIComponent(JSON.stringify({ client_id: 'test-client' }));
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-approve')).toBeEnabled();
  await page.locator('#oauth-approve').click();
  await started;
  expect(approvalAccount).toBe('123');
  accountId = 'next-account';
  await page.clock.setFixedTime(new Date(Date.now() + 5000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#oauth-account')).toHaveText('next-account@example.test');
  await expect.poll(() => aborted).toBe(true);
  releaseApproval();
  await finished;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect(page).not.toHaveURL(/stale-oauth-redirect/);
  await expect(page.locator('#calendar-widget')).toBeVisible();
});

test('same-account email verification refresh unblocks pending OAuth consent without reload', async ({
  page,
}) => {
  let current = { ...profile, emailVerified: false };
  let consentGetAccount: string | undefined;
  let consentPostAccount: string | undefined;

  await page.route('**/api/profile', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: current });
  });
  await page.route('**/api/calendar**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { month: '2026-12', days: [], months: [], snapshot: 1 } });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });
  await page.route('**/api/oauth/consent**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current.id);
    if (rejected) {
      return;
    }
    if (route.request().method() === 'GET') {
      consentGetAccount = route.request().headers()[accountHeader];
      await route.fulfill({
        json: {
          name: 'Test assistant',
          returnHost: 'assistant.example',
          scope: 'calendar:read',
        },
      });
      return;
    }
    consentPostAccount = route.request().headers()[accountHeader];
    await route.fulfill({ json: { redirect: 'http://127.0.0.1:8770/?month=2026-12' } });
  });

  const oauth = encodeURIComponent(JSON.stringify({ client_id: 'test-client' }));
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-dialog')).toBeVisible();
  await expect(page.locator('#oauth-error')).toHaveText('Verify your email before continuing.');
  await expect(page.locator('#oauth-approve')).toBeDisabled();

  // Verify email on the same account and return focus to this tab.
  current = { ...current, emailVerified: true };
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.locator('#oauth-error')).toBeHidden();
  await expect(page.locator('#oauth-app-name')).toHaveText('Test assistant');
  await expect(page.locator('#oauth-account')).toHaveText('unverified@example.test');
  await expect(page.locator('#oauth-approve')).toBeEnabled();
  expect(consentGetAccount).toBe('123');

  await page.locator('#oauth-approve').click();
  await expect.poll(() => consentPostAccount).toBe('123');
});

test('sign-out disables button, ignores concurrent refreshes, and recovers after failure', async ({
  page,
}) => {
  const accountAProfile = {
    ...profile,
    id: 'user-a',
    language: 'en',
    time_zone: 'UTC',
    email: 'a@example.test',
    emailVerified: true,
  };
  let signedOut = false;
  let logoutCalls = 0;
  let logoutAborted = false;
  let inspectCalls = 0;
  let trackingDuringLogout = false;
  let profileCallsDuringLogout = 0;
  let markFirstLogoutStarted!: () => void;
  const firstLogoutStarted = new Promise<void>((resolve) => {
    markFirstLogoutStarted = resolve;
  });
  let releaseFirstLogout!: () => void;
  const allowFirstLogout = new Promise<void>((resolve) => {
    releaseFirstLogout = resolve;
  });

  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/auth/logout')) {
      logoutAborted = true;
    }
  });

  await page.addInitScript((id: string) => {
    localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify([id]));
  }, accountAProfile.id);
  await page.route('**/api/calendar**', async (route) => {
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    await route.fulfill({ json: { month, days: [], months: [], snapshot: 1 } });
  });
  await page.route('**/api/events**', async (route) => {
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } });
  });
  await page.route('**/api/profile', async (route) => {
    if (trackingDuringLogout) {
      profileCallsDuringLogout += 1;
    }
    if (signedOut) {
      await route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return;
    }
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: accountAProfile });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });
  await page.route('**/api/oauth/connections', async (route) => {
    const rejected = await rejectMismatchedAccount(route, accountAProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { connections: [], nextCursor: null } });
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
  await page.route('**/api/auth/email/inspect', (route) => {
    inspectCalls += 1;
    return route.fulfill({ json: { purpose: 'verify', settingPassword: false, language: 'en' } });
  });
  await page.route('**/api/auth/logout', async (route) => {
    logoutCalls += 1;
    if (logoutCalls === 1) {
      markFirstLogoutStarted();
      await allowFirstLogout;
      await route.fulfill({ status: 500, json: { error: 'Could not process the request.' } });
      return;
    }
    signedOut = true;
    await route.fulfill({ json: { ok: true } });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#sign-out')).toBeEnabled();

  trackingDuringLogout = true;
  await page.locator('#sign-out').click();
  await firstLogoutStarted;
  await expect(page.locator('#sign-out')).toBeDisabled();

  // Neither passive focus nor explicit #email hashchange may abort or bypass in-flight sign-out.
  await page.clock.setFixedTime(new Date(Date.now() + 2000));
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    location.hash = `#email=${'a'.repeat(43)}`;
  });
  await page.waitForTimeout(100);
  expect(logoutCalls).toBe(1);
  expect(logoutAborted).toBe(false);
  expect(inspectCalls).toBe(0);
  expect(profileCallsDuringLogout).toBe(0);

  // First logout fails -> error banner shown and Sign Out re-enabled for retry.
  trackingDuringLogout = false;
  releaseFirstLogout();
  await expect(page.locator('#settings-error')).toHaveText('Could not process the request.');
  await expect(page.locator('#sign-out')).toBeEnabled();

  // Clear test hash and retry sign-out cleanly.
  await page.evaluate(() => {
    history.replaceState(null, '', '/?month=2026-12');
  });
  await page.locator('#sign-out').click();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  expect(logoutCalls).toBe(2);
  expect(logoutAborted).toBe(false);
});

test('OAuth consent closes locally if deny fails and ignores blank scope tokens', async ({
  page,
}) => {
  const verifiedProfile = { ...profile, emailVerified: true };
  let denyCalls = 0;

  await page.route('**/api/profile', async (route) => {
    const rejected = await rejectMismatchedAccount(route, verifiedProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: verifiedProfile });
  });
  await page.route('**/api/calendar**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, verifiedProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { month: '2026-12', days: [], months: [], snapshot: 1 } });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, verifiedProfile.id);
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });
  await page.route('**/api/oauth/consent**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, verifiedProfile.id);
    if (rejected) {
      return;
    }
    if (route.request().method() === 'GET') {
      await route.fulfill({
        json: {
          name: 'Test assistant',
          returnHost: 'assistant.example',
          scope: '  calendar:read   ',
        },
      });
      return;
    }
    denyCalls += 1;
    await route.fulfill({ status: 500, json: { error: 'Could not process the request.' } });
  });

  const oauth = encodeURIComponent(JSON.stringify({ client_id: 'test-client' }));
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-dialog')).toBeVisible();
  await expect(page.locator('#oauth-permissions li')).toHaveCount(1);

  await page.locator('#oauth-deny').click();
  await expect(page.locator('#oauth-dialog')).not.toBeVisible();
  await expect(page).not.toHaveURL(/[?&]oauth=/);
  expect(denyCalls).toBe(1);
});
