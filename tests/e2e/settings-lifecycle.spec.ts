import { test, expect, type Page, type Route } from '@playwright/test';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';
import {
  decodeConnectionCursor,
  encodeConnectionCursor,
  type ConnectionItem,
} from '../../src/shared/connections-api.js';

interface MockProfile {
  id: string;
  language: string;
  time_zone: string;
  created_at: string;
  email: string | null;
  emailVerified: boolean;
  telegram: { id: string } | null;
  whatsapp: { implemented: false; linked: false };
}

function makeProfile(overrides: Partial<MockProfile> & { id: string }): MockProfile {
  return {
    language: 'en',
    time_zone: 'UTC',
    created_at: '2026-12-01',
    email: `${overrides.id}@example.test`,
    emailVerified: true,
    telegram: null,
    whatsapp: { implemented: false, linked: false },
    ...overrides,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function safeFulfill(route: Route, options: Parameters<Route['fulfill']>[0]) {
  try {
    await route.fulfill(options);
  } catch {
    /* Client already aborted the request. */
  }
}

const accountHeader = ACCOUNT_PRECONDITION_HEADER.toLowerCase();

async function rejectMismatchedAccount(route: Route, current: MockProfile): Promise<boolean> {
  const expected = route.request().headers()[accountHeader];
  if (expected !== undefined && expected !== current.id) {
    await route.fulfill({
      status: 409,
      json: { error: 'Calendar changed. Refresh and try again.' },
    });
    return true;
  }
  return false;
}

async function mockBaseRoutes(
  page: Page,
  getProfile: () => MockProfile,
  {
    connections = () => [] as ConnectionItem[],
    onPatchProfile,
  }: {
    connections?: () => ConnectionItem[];
    onPatchProfile?: (route: Route) => Promise<void>;
  } = {},
) {
  await page.addInitScript(
    (ids: string[]) => {
      localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify(ids));
    },
    [
      getProfile().id,
      'account-a',
      'account-b',
      'translated-account',
      'tg-account',
      'email-account',
    ],
  );
  await page.route('**/api/profile', async (route) => {
    const rejected = await rejectMismatchedAccount(route, getProfile());
    if (rejected) {
      return;
    }
    if (route.request().method() === 'PATCH' && onPatchProfile) {
      await onPatchProfile(route);
      return;
    }
    await route.fulfill({ json: getProfile() });
  });
  await page.route('**/api/calendar**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, getProfile());
    if (rejected) {
      return;
    }
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    await route.fulfill({ json: { month, days: [], months: [], snapshot: 1 } });
  });
  await page.route('**/api/events**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, getProfile());
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } });
  });
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, getProfile());
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });
  await page.route('**/api/oauth/connections', async (route) => {
    const rejected = await rejectMismatchedAccount(route, getProfile());
    if (rejected) {
      return;
    }
    await route.fulfill({ json: { connections: connections(), nextCursor: null } });
  });
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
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
  await page.route('**/api/auth/email/complete', (route) =>
    route.fulfill({ json: { status: 'approved' } }),
  );
}

test('translated disconnect labels remain whole beside connection metadata', async ({ page }) => {
  const profile = makeProfile({ id: 'translated-account', language: 'uk' });
  await mockBaseRoutes(page, () => profile, {
    connections: () => [
      {
        id: 'translated-grant',
        name: 'ChatGPT',
        scope: 'calendar:read calendar:write',
        created_at: 1_800_000_000,
      },
    ],
  });
  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-mcp').click();
  const disconnect = page.locator('[data-connection-id="translated-grant"] button');
  await expect(disconnect).toHaveText('Відключити');
  const layout = await disconnect.evaluate((button) => {
    const text = document.createRange();
    text.selectNodeContents(button);
    return { lines: text.getClientRects().length, width: button.getBoundingClientRect().width };
  });
  expect(layout.lines).toBe(1);
  expect(layout.width).toBeGreaterThanOrEqual(44);
});

test('delayed Telegram linking after close and account switch never starts polling or leaks errors', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({ id: 'account-a', email: 'a@example.test' });
  const linkStarted = deferred();
  const linkMayFinish = deferred();
  let linkAborted = false;
  let statusPolls = 0;

  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/account/telegram') && request.method() === 'POST') {
      linkAborted = true;
    }
  });

  await mockBaseRoutes(page, () => current);
  await page.route('**/api/account/telegram', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    if (route.request().method() === 'POST') {
      linkStarted.resolve();
      await linkMayFinish.promise;
      await safeFulfill(route, {
        json: {
          botUrl: 'https://t.me/daymerit_bot?start=stale-challenge',
          challenge: 'stale-challenge',
          expiresAt: Date.now() + 60_000,
        },
      });
      return;
    }
    await route.fulfill({ json: current });
  });
  await page.route('**/api/account/telegram/status**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    statusPolls += 1;
    await route.fulfill({ json: { status: 'expired' } });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-messengers').click();
  await page.locator('#link-telegram').click();
  await linkStarted.promise;

  // Leave Messengers and switch to Account B before the link POST resolves.
  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  expect(linkAborted).toBe(true);

  current = makeProfile({ id: 'account-b', email: 'b@example.test' });
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('#connect-channel-messengers').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();

  linkMayFinish.resolve();
  await page.clock.runFor(6000);

  expect(statusPolls).toBe(0);
  await expect(page.locator('#telegram-link-open')).toBeHidden();
  await expect(page.locator('#connect-page-error')).toHaveCount(0);
});

test('closing Settings aborts an active Telegram link poll and prevents post-close reload', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  const current = makeProfile({ id: 'account-a', email: 'a@example.test' });
  const pollStarted = deferred();
  const pollMayFinish = deferred();
  let pollAborted = false;
  let pollCount = 0;

  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/account/telegram/status')) {
      pollAborted = true;
    }
  });

  await mockBaseRoutes(page, () => current);
  await page.route('**/api/account/telegram', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    expect(route.request().headers()[accountHeader]).toBe('account-a');
    await route.fulfill({
      json: {
        botUrl: 'https://t.me/daymerit_bot?start=live-challenge',
        challenge: 'live-challenge',
        expiresAt: new Date('2026-12-08T12:05:00Z').getTime(),
      },
    });
  });
  await page.route('**/api/account/telegram/status**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    expect(route.request().headers()[accountHeader]).toBeUndefined();
    pollCount += 1;
    pollStarted.resolve();
    await pollMayFinish.promise;
    await safeFulfill(route, { json: { status: 'approved' } });
  });

  await page.goto('/?month=2026-12');
  await page.evaluate(() => {
    document.documentElement.dataset.sentinel = '1';
  });
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-messengers').click();
  await page.locator('#link-telegram').click();
  await expect(page.locator('#telegram-link-open')).toBeVisible();

  // Trigger the initial poll, then leave Messengers while the status check is pending.
  await page.clock.runFor(1600);
  await pollStarted.promise;
  expect(pollCount).toBe(1);

  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  expect(pollAborted).toBe(true);

  pollMayFinish.resolve();
  await page.clock.runFor(5000);

  // Page did not reload and no further polls occurred.
  expect(await page.evaluate(() => document.documentElement.dataset.sentinel)).toBe('1');
  expect(pollCount).toBe(1);

  await page.locator('#connect-channel-messengers').click();
  await expect(page.locator('#telegram-link-open')).toBeHidden();
  await expect(page.locator('#connect-page-error')).toHaveCount(0);
});

test('passive account switch clears existing errors and cancels delayed MCP disconnect', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({
    id: 'account-a',
    email: 'a@example.test',
    emailVerified: false,
  });
  let currentConnections: ConnectionItem[] = [
    {
      id: 'conn-a',
      name: 'Assistant A',
      scope: 'calendar:read calendar:write',
      created_at: 1765195200,
    },
  ];
  const deleteStarted = deferred();
  const deleteMayFinish = deferred();
  let deleteAborted = false;
  let connectionsFetchesForB = 0;

  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/oauth/connections/conn-a') && request.method() === 'DELETE') {
      deleteAborted = true;
    }
  });

  await mockBaseRoutes(page, () => current, {
    connections: () => {
      if (current.id === 'account-b') {
        connectionsFetchesForB += 1;
      }
      return currentConnections;
    },
  });
  await page.route('**/api/profile', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 500, json: { error: 'Account A error.' } });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api/oauth/connections/conn-a', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    deleteStarted.resolve();
    await deleteMayFinish.promise;
    await safeFulfill(route, { status: 500, json: { error: 'Stale disconnect error.' } });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.locator('#connection-list')).toContainText('Assistant A');

  // Show an error on Account A, then start a delayed MCP disconnect.
  await page.locator('[data-connect-language-picker="true"] summary').click();
  await page.locator('[data-connect-language-picker="true"] button[lang="de"]').click();
  await expect(page.locator('#connect-page-error')).toHaveText('Account A error.');
  await page.locator('#connection-list button').click();
  await deleteStarted.promise;

  // Switch directly to Account B via passive focus refresh while MCP connect stays open.
  current = makeProfile({ id: 'account-b', email: 'b@example.test' });
  currentConnections = [
    {
      id: 'conn-b',
      name: 'Assistant B',
      scope: 'calendar:read',
      created_at: 1765108800,
    },
  ];
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.locator('#connection-list')).toContainText('Assistant B');
  await expect(page.locator('#connect-page-error')).toHaveCount(0);
  expect(deleteAborted).toBe(true);

  const fetchesBeforeFinish = connectionsFetchesForB;
  deleteMayFinish.resolve();
  await page.clock.runFor(500);

  await expect(page.locator('#connect-page-error')).toHaveCount(0);
  expect(connectionsFetchesForB).toBe(fetchesBeforeFinish);
});

test('data export cancels on Settings close and passive account switch without leaking lock or download', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({ id: 'account-a', email: 'a@example.test' });
  let exportStarted = deferred();
  let exportMayFinish = deferred();
  let delayNextRubric = false;
  let abortedExports = 0;
  let downloads = 0;

  page.on('download', () => {
    downloads += 1;
  });
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/rubric') && request.headers()[accountHeader]) {
      abortedExports += 1;
    }
  });

  await mockBaseRoutes(page, () => current);
  await page.route('**/api/rubric', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    if (delayNextRubric && route.request().headers()[accountHeader]) {
      delayNextRubric = false;
      exportStarted.resolve();
      await exportMayFinish.promise;
      await safeFulfill(route, { status: 500, json: { error: 'Export failed late.' } });
      return;
    }
    await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();

  // Case 1: Close Settings while export is in flight.
  delayNextRubric = true;
  await page.locator('#download-data').click();
  await exportStarted.promise;
  await expect(page.locator('#download-data')).toBeDisabled();

  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  expect(abortedExports).toBe(1);
  exportMayFinish.resolve();

  await page.locator('#settings-trigger').click();
  await expect(page.locator('#download-data')).toBeEnabled();
  await expect(page.locator('#export-status')).toHaveText('');

  // Case 2: Switch accounts while export is in flight and Settings stays open.
  exportStarted = deferred();
  exportMayFinish = deferred();
  delayNextRubric = true;
  await page.locator('#download-data').click();
  await exportStarted.promise;
  await expect(page.locator('#download-data')).toBeDisabled();

  current = makeProfile({ id: 'account-b', email: 'b@example.test' });
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.locator('#account-email-value')).toContainText('b@example.test');
  await expect(page.locator('#download-data')).toBeEnabled();
  await expect(page.locator('#export-status')).toHaveText('');
  expect(abortedExports).toBe(2);

  exportMayFinish.resolve();
  await page.clock.runFor(500);
  await expect(page.locator('#export-status')).toHaveText('');
  expect(downloads).toBe(0);
});

test('same-account language save preserves concurrent profile updates and avoids stale rollback', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({
    id: 'account-a',
    language: 'de',
    email: 'a@example.test',
    emailVerified: false,
    telegram: null,
  });
  let patchStarted = deferred();
  let patchMayFinish = deferred();
  let patchStatus = 200;

  await mockBaseRoutes(page, () => current, {
    onPatchProfile: async (route) => {
      patchStarted.resolve();
      await patchMayFinish.promise;
      const body = route.request().postDataJSON() as { language?: string; timeZone?: string };
      await route.fulfill({
        status: patchStatus,
        json:
          patchStatus === 200
            ? {
                ...current,
                ...(body.language ? { language: body.language } : {}),
                ...(body.timeZone ? { time_zone: body.timeZone } : {}),
              }
            : { error: 'Could not save.' },
      });
    },
  });

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toHaveText('a@example.test');
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await page.locator('#connections-trigger').click();
  await expect(page.locator('#connect-channel-messengers')).not.toContainText('Telegram:');
  await page.locator('#connections-close').click();

  // Start language save to French from the top-bar language menu, then refresh same account with updated emailVerified + telegram.
  await page.locator('#calendar-language').click();
  await page.locator('#calendar-language-options button[lang="fr"]').click();
  await patchStarted.promise;

  current = makeProfile({
    id: 'account-a',
    language: 'fr',
    email: 'a@example.test',
    emailVerified: true,
    telegram: { id: 'tg-42' },
  });
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toHaveText('a@example.test ✓');

  // When PATCH resolves, updated fields must stay intact instead of reverting to pre-await snapshot.
  patchMayFinish.resolve();
  await expect(page.locator('#account-email-value')).toHaveText('a@example.test ✓');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await page.locator('#connections-trigger').click();
  await expect(page.locator('#connect-channel-messengers')).toContainText('Connecté');
  await page.locator('#connections-close').click();

  // Now start another language save (it) that will fail with 500, while refresh updates language to es.
  patchStarted = deferred();
  patchMayFinish = deferred();
  patchStatus = 500;
  await page.locator('#calendar-language').click();
  await expect(page.locator('#calendar-language-options button[lang="fr"]')).toBeEnabled();
  await page.locator('#calendar-language-options button[lang="it"]').click();
  await patchStarted.promise;

  current = { ...current, language: 'es' };
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');

  // Late 500 for 'it' must NOT roll back 'es' to 'fr' or show a stale error.
  patchMayFinish.resolve();
  await page.locator('#calendar-language').click();
  await expect(page.locator('#calendar-language-options button[lang="it"]')).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('#calendar-language-error')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('ritm-language'))).toBe('es');
});

test('empty-account Telegram adoption poll succeeds across session transition without conflict', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({
    id: 'empty-account',
    email: 'adopt@example.test',
    telegram: null,
  });
  let statusHeader: string | undefined;
  let statusPolls = 0;

  await mockBaseRoutes(page, () => current);
  await page.route('**/api/account/telegram', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    expect(route.request().headers()[accountHeader]).toBe('empty-account');
    await route.fulfill({
      json: {
        botUrl: 'https://t.me/daymerit_bot?start=adopt-challenge',
        challenge: 'adopt-challenge',
        expiresAt: new Date('2026-12-08T12:05:00Z').getTime(),
      },
    });
  });
  await page.route('**/api/account/telegram/status**', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    statusHeader = route.request().headers()[accountHeader];
    statusPolls += 1;
    await route.fulfill({
      json: { status: current.id === 'telegram-owner' ? 'approved' : 'pending' },
    });
  });

  await page.goto('/?month=2026-12');
  await page.evaluate(() => {
    document.documentElement.dataset.sentinel = '1';
  });
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-messengers').click();
  await page.locator('#link-telegram').click();
  await expect(page.locator('#telegram-link-open')).toBeVisible();

  // Server adopts the empty email account into the existing Telegram owner account.
  current = makeProfile({
    id: 'telegram-owner',
    email: 'adopt@example.test',
    telegram: { id: 'tg-77' },
  });
  await page.clock.runFor(1600);

  await expect(page.locator('html')).not.toHaveAttribute('data-sentinel', '1');
  expect(statusPolls).toBe(1);
  expect(statusHeader).toBeUndefined();
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  await expect(page.locator('#connect-page-error')).toHaveCount(0);
});

test('markdown export pins initial profile to displayed account when cookie already switched', async ({
  page,
}) => {
  let current = makeProfile({ id: 'account-a', email: 'a@example.test' });
  let switched = false;
  let exportProfileHeader: string | undefined;
  let requestsAfterSwitch = 0;
  let downloads = 0;

  page.on('download', () => {
    downloads += 1;
  });
  page.on('request', (request) => {
    if (!switched) {
      return;
    }
    if (request.url().includes('/api/profile')) {
      exportProfileHeader = request.headers()[accountHeader];
    } else if (request.url().includes('/api/rubric') || request.url().includes('/api/events')) {
      requestsAfterSwitch += 1;
    }
  });

  await mockBaseRoutes(page, () => current);

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toContainText('a@example.test');

  // Cookie switches to Account B before the user clicks export (no focus refresh yet).
  current = makeProfile({ id: 'account-b', email: 'b@example.test' });
  switched = true;
  await page.locator('#download-data').click();

  await expect(page.locator('#export-status')).toHaveText(
    'Calendar changed. Refresh and try again.',
  );
  await expect(page.locator('#download-data')).toBeEnabled();
  expect(exportProfileHeader).toBe('account-a');
  expect(requestsAfterSwitch).toBe(0);
  expect(downloads).toBe(0);
});

test('Settings dialog syncs native close, guards MCP/Telegram double-click, and hides expired Telegram spinner', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({
    id: 'account-a',
    email: 'a@example.test',
    emailVerified: true,
    telegram: { id: 'tg-1' },
  });
  let connections: ConnectionItem[] = [
    {
      id: 'conn-1',
      name: 'Claude',
      scope: 'calendar:read calendar:write',
      created_at: 1765195200,
    },
  ];
  let deleteCalls = 0;
  let telegramDeleteCalls = 0;
  const deleteStarted = deferred();
  const deleteMayFinish = deferred();
  const telegramDeleteStarted = deferred();
  const telegramDeleteMayFinish = deferred();

  await mockBaseRoutes(page, () => current, {
    connections: () => connections,
  });
  await page.route('**/api/oauth/connections/conn-1', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    deleteCalls += 1;
    deleteStarted.resolve();
    await deleteMayFinish.promise;
    connections = [];
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/account/telegram', async (route) => {
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    if (route.request().method() === 'DELETE') {
      telegramDeleteCalls += 1;
      telegramDeleteStarted.resolve();
      await telegramDeleteMayFinish.promise;
      current = { ...current, telegram: null };
      await route.fulfill({ json: current });
      return;
    }
    await route.fulfill({
      json: {
        botUrl: 'https://t.me/daymerit_bot?start=expiring-challenge',
        challenge: 'expiring-challenge',
        expiresAt: new Date('2026-12-08T12:00:01Z').getTime(),
      },
    });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await expect(page).toHaveURL(/\/settings/);

  // Escape closes Settings via URL history, and browser Forward/trigger both reopen it cleanly.
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await expect(page).not.toHaveURL(/\/settings/);
  await page.goForward();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();

  // Open Connections from Settings and verify Escape + Back/Forward sync cleanly.
  await page.locator('#settings-connections-link').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await expect(page).toHaveURL(/\/connections/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#connections-dialog')).not.toBeVisible();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await page.locator('#connections-trigger').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();

  // MCP Disconnect disables while deleting so repeated clicks never duplicate DELETE.
  await page.locator('#connect-channel-mcp').click();
  const mcpButton = page.locator('#connection-list button');
  await expect(mcpButton).toBeEnabled();
  await mcpButton.click();
  await deleteStarted.promise;
  await expect(mcpButton).toBeDisabled();
  deleteMayFinish.resolve();
  await expect(page.locator('#connection-list')).toContainText('No apps connected yet.');
  expect(deleteCalls).toBe(1);

  // Telegram Disconnect disables while deleting so repeated clicks never abort/duplicate DELETE.
  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connect-channel-messengers').click();
  const tgButton = page.locator('#link-telegram');
  await expect(tgButton).toHaveText('Disconnect');
  await tgButton.click();
  await telegramDeleteStarted.promise;
  await expect(tgButton).toBeDisabled();
  telegramDeleteMayFinish.resolve();
  await expect(tgButton).toHaveText('Connect');
  await expect(tgButton).toBeEnabled();
  expect(telegramDeleteCalls).toBe(1);

  // Client-side Telegram link expiry stops polling, hides the spinner link, and surfaces expiry error.
  await tgButton.click();
  await expect(page.locator('#telegram-link-open')).toBeVisible();
  await page.clock.runFor(2000);
  await expect(page.locator('#telegram-link-open')).toBeHidden();
  await expect(page.locator('#connect-page-error')).toHaveText('This link request has expired.');
});

test('Settings AI connections paginate >100 grants on demand with metadata differentiation and deletion/account fences', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  let current = makeProfile({ id: 'account-a', email: 'a@example.test' });
  const allConnections: ConnectionItem[] = Array.from({ length: 105 }, (_, index) => ({
    id: `grant-${String(105 - index).padStart(3, '0')}`,
    name: index % 2 === 0 ? 'ChatGPT' : 'Claude',
    scope: index === 0 ? 'calendar:read calendar:write' : 'calendar:read',
    created_at: 1765195200 - index * 3600,
  }));
  const accountBConnections: ConnectionItem[] = [
    {
      id: 'grant-b-1',
      name: 'Grok',
      scope: 'calendar:read',
      created_at: 1765195200,
    },
  ];
  let listRequests = 0;
  let cursorRequests = 0;
  const deletedIds = new Set<string>();

  await mockBaseRoutes(page, () => current);
  await page.route('**/api/oauth/connections**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'DELETE' && url.pathname.startsWith('/api/oauth/connections/')) {
      const rejected = await rejectMismatchedAccount(route, current);
      if (rejected) {
        return;
      }
      const id = decodeURIComponent(url.pathname.slice('/api/oauth/connections/'.length));
      deletedIds.add(id);
      await route.fulfill({ json: { ok: true } });
      return;
    }
    if (url.pathname !== '/api/oauth/connections') {
      await route.fallback();
      return;
    }
    const rejected = await rejectMismatchedAccount(route, current);
    if (rejected) {
      return;
    }
    listRequests += 1;
    const source = (current.id === 'account-a' ? allConnections : accountBConnections).filter(
      (item) => !deletedIds.has(item.id),
    );
    const cursorParam = url.searchParams.get('cursor');
    let eligible = source;
    if (cursorParam) {
      cursorRequests += 1;
      const decoded = decodeConnectionCursor(cursorParam);
      if (!decoded) {
        await route.fulfill({ status: 400, json: { error: 'Invalid cursor.' } });
        return;
      }
      eligible = source.filter(
        (item) =>
          item.created_at < decoded.created_at ||
          (item.created_at === decoded.created_at && item.id < decoded.id),
      );
    }
    const slice = eligible.slice(0, 100);
    const last = slice.at(-1);
    const nextCursor =
      eligible.length > 100 && last
        ? encodeConnectionCursor({ created_at: last.created_at, id: last.id })
        : null;
    await route.fulfill({ json: { connections: slice, nextCursor } });
  });

  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.locator('#connection-list li[data-connection-id]')).toHaveCount(100);
  // No eager page-2 load before explicit click.
  expect(listRequests).toBe(1);
  expect(cursorRequests).toBe(0);

  // Differentiated metadata renders scope and timestamp per grant.
  await expect(page.locator('[data-connection-id="grant-105"] small')).toContainText(
    'Read and write',
  );
  await expect(page.locator('[data-connection-id="grant-104"] small')).toContainText('Read only');

  // Explicit Load more fetches remaining 5 grants and hides Load more once exhausted.
  const loadMore = page.locator('#load-more-connections');
  await expect(loadMore).toBeVisible();
  await loadMore.click();
  await expect(page.locator('#connection-list li[data-connection-id]')).toHaveCount(105);
  await expect(loadMore).toBeHidden();
  expect(cursorRequests).toBe(1);

  // Disconnecting a grant on page 2 removes it while preserving the rest of page 2.
  await page.locator('[data-connection-id="grant-001"] button').click();
  await expect(page.locator('[data-connection-id="grant-001"]')).toHaveCount(0);
  await expect(page.locator('#connection-list li[data-connection-id]')).toHaveCount(104);

  // Passive account switch resets pagination cleanly to Account B's grants.
  current = makeProfile({ id: 'account-b', email: 'b@example.test' });
  await page.clock.runFor(2000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#connection-list li[data-connection-id]')).toHaveCount(1);
  await expect(page.locator('[data-connection-id="grant-b-1"]')).toContainText('Grok');
  await expect(loadMore).toBeHidden();
});

test('settings sticky header stays pinned with zero top-padding shift while scrolling', async ({
  page,
}) => {
  const profile = makeProfile({ id: 'account-a' });
  await mockBaseRoutes(page, () => profile);
  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  const dialog = page.locator('#settings-dialog');
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(420);

  const metrics = await dialog.evaluate((element) => {
    const title = element.querySelector('#settings-title');
    if (!(title instanceof HTMLElement)) {
      throw new Error('Missing settings title');
    }
    element.scrollTop = 0;
    const topBefore = title.getBoundingClientRect().top;
    const horizontalOverflowBefore = element.scrollWidth - element.clientWidth;
    element.scrollTop = 240;
    const scrolled = element.scrollTop;
    const topAfter = title.getBoundingClientRect().top;
    const horizontalOverflowAfter = element.scrollWidth - element.clientWidth;
    return {
      scrolled,
      shift: Math.abs(topAfter - topBefore),
      horizontalOverflowBefore,
      horizontalOverflowAfter,
    };
  });

  expect(metrics.scrolled).toBeGreaterThan(0);
  expect(metrics.shift).toBeLessThan(0.5);
  expect(metrics.horizontalOverflowBefore).toBeLessThanOrEqual(1);
  expect(metrics.horizontalOverflowAfter).toBeLessThanOrEqual(1);
});
