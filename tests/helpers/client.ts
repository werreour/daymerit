import { type Activity, type Profile } from '../../src/client/api/index.js';
import {
  createCalendarStore,
  createSessionStore,
  type CalendarApiDeps,
  type SessionApiDeps,
  type SessionEnvironment,
} from '../../src/client/stores/index.js';

export function makeProfile(id: string, overrides: Partial<Profile> = {}): Profile {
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

export function makeEvent(id: string, date: string, userId = 'user-a', points = 2): Activity {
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

export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function sessionFixture(path = '/') {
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
