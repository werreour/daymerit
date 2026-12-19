import { expect, type Page, type Route } from '@playwright/test';
import type { ActivityRecord } from '../../../src/shared/calendar-api.js';
import type { Profile } from '../../../src/client/api/account.js';
import type { ConnectionItem } from '../../../src/shared/connections-api.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../../src/shared/config.js';
export function makeProfile(overrides: Partial<Profile> & { id: string }): Profile {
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

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export async function safeFulfill(route: Route, options: Parameters<Route['fulfill']>[0]) {
  try {
    await route.fulfill(options);
  } catch (error) {
    if (!/aborted|cancelled/i.test(route.request().failure()?.errorText ?? '')) {
      throw error;
    }
  }
}

export function heldRequest(page: Page) {
  const reached = deferred();
  const gate = deferred();
  const completed = deferred();
  let cancellation: Promise<import('@playwright/test').Request>;
  return {
    reached: reached.promise,
    async hold(route: Route, json: unknown, status = 200) {
      cancellation = page.waitForEvent('requestfailed', (request) => request === route.request());
      reached.resolve();
      await gate.promise;
      await safeFulfill(route, { json, status });
      completed.resolve();
    },
    async release() {
      gate.resolve();
      const [failed] = await Promise.all([cancellation, completed.promise]);
      expect(failed.failure()?.errorText).toMatch(/aborted|cancelled/i);
    },
  };
}

export const accountHeader = ACCOUNT_PRECONDITION_HEADER.toLowerCase();

export async function rejectMismatchedAccount(
  route: Route,
  current: Profile | string,
): Promise<boolean> {
  const expected = route.request().headers()[accountHeader];
  if (expected !== undefined && expected !== (typeof current === 'string' ? current : current.id)) {
    await route.fulfill({
      status: 409,
      json: { error: 'Calendar changed. Refresh and try again.', code: 'CALENDAR_CHANGED' },
    });
    return true;
  }
  return false;
}

export async function mockBaseRoutes(
  page: Page,
  getProfile: () => Profile,
  {
    connections = () => [],
    seenAccounts = [],
    onPatchProfile,
  }: {
    connections?: () => ConnectionItem[];
    seenAccounts?: string[];
    onPatchProfile?: (route: Route) => Promise<void>;
  } = {},
) {
  await page.addInitScript(
    (ids: string[]) => {
      localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify(ids));
    },
    [getProfile().id, ...seenAccounts],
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

export function makeEvent(
  id: string,
  date: string,
  time: string,
  points: number,
  userId = 'user-1',
): ActivityRecord {
  return {
    id,
    user_id: userId,
    date,
    time,
    title: `Activity ${id}`,
    points,
    context: `Context for ${id}`,
    description: `Description for ${id}`,
    version: 1,
    created_at: date,
    updated_at: date,
  };
}

export function calendarProfile(id: string, overrides: Partial<Profile> = {}) {
  return makeProfile({ id, created_at: '2026-10-01', ...overrides });
}
