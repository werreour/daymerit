import { batch, computed, signal } from '@preact/signals';
import { isSupportedLanguage } from '../../shared/i18n/languages.js';
import type { Guide } from '../../shared/schemas.js';
import { getProfile, updateProfile, type Profile } from '../api/account.js';
import { getAuthOptions, inspectEmailChallenge, logoutSession } from '../api/auth.js';
import {
  getCalendarOverview,
  getEventById,
  getEventsPage,
  type Activity,
  type ActivityPage,
  type CalendarOverview,
} from '../api/calendar.js';
import { getScoringGuide } from '../api/guide.js';
import {
  ApiError,
  errorMessage,
  isConflictError,
  isUnauthorizedError,
  type ConditionalResult,
} from '../api/transport.js';
import {
  eventWindowForRoute,
  iso,
  setCalendarTimeZone,
  today,
  todayInTimeZone,
  visibleMonthForRoute,
  type EventWindow,
} from '../calendar/model.js';
import { formatRouteHref, hasExplicitRoute, parseRoute } from '../calendar/route-url.js';
import { getLanguage, setLanguage } from '../i18n/register.js';
import type { CalendarStore } from './calendar-store.js';

export type AppPhase = 'loading' | 'signed_out' | 'authenticated' | 'error';
export type AuthMode = 'login' | 'register' | 'forgot' | 'complete' | 'waiting';
export type ProfileUpdate = Profile | ((current: Profile) => Profile);
export type ProfileSetter = (update: ProfileUpdate) => void;

export interface AuthBootstrap {
  token: string | null;
  mode: AuthMode;
  purpose: string;
  proofSalt: string;
  settingPassword: boolean;
  requiresPassword: boolean;
  inspectError: string | null;
  telegramAvailable: boolean;
  language?: string | undefined;
}

export interface OAuthRequest {
  raw: string;
  profile: Profile;
}

export interface SessionApiDeps {
  getProfile: typeof getProfile;
  updateProfile: typeof updateProfile;
  getAuthOptions: typeof getAuthOptions;
  inspectEmailChallenge: typeof inspectEmailChallenge;
  logoutSession: typeof logoutSession;
  getCalendarOverview: typeof getCalendarOverview;
  getEventsPage: typeof getEventsPage;
  getEventById: typeof getEventById;
  getScoringGuide: typeof getScoringGuide;
}

export interface SessionEnvironment {
  getUrl: () => URL;
  getHash: () => string;
  replaceUrl: (href: string) => void;
  reloadPage: () => void;
  now: () => number;
}

class AccountChanged extends Error {}
class CalendarChanged extends Error {}

interface AuthenticatedSnapshot {
  kind: 'authenticated';
  profile: Profile;
  timeZone: string;
  language: string;
  previewLanguage: boolean;
  overviewMonth: string;
  overviewResult: ConditionalResult<CalendarOverview>;
  redirectMonth: string | null;
  guideResult: ConditionalResult<Guide>;
  eventWindow: EventWindow | null;
  eventWindowResult: ConditionalResult<ActivityPage> | null;
  resolvedEvent: Activity | null;
  missingEventId: string | null;
}

type SessionLoadResult =
  | { kind: 'signed_out'; bootstrap: AuthBootstrap }
  | { kind: 'http_error'; copy: string }
  | AuthenticatedSnapshot;

const defaultApi: SessionApiDeps = {
  getProfile,
  updateProfile,
  getAuthOptions,
  inspectEmailChallenge,
  logoutSession,
  getCalendarOverview,
  getEventsPage,
  getEventById,
  getScoringGuide,
};

const defaultEnv: SessionEnvironment = {
  getUrl: () => new URL(location.href),
  getHash: () => location.hash,
  replaceUrl: (href) => history.replaceState(history.state, '', href),
  reloadPage: () => location.reload(),
  now: () => Date.now(),
};

function readEmailHash(hash: string): string | null {
  return new URLSearchParams(hash.slice(1)).get('email');
}

function syncOAuthProfile(current: OAuthRequest | null, profile: Profile): OAuthRequest | null {
  if (
    !current ||
    current.profile.id !== profile.id ||
    (current.profile.emailVerified === profile.emailVerified &&
      current.profile.email === profile.email)
  ) {
    return current;
  }
  return { raw: current.raw, profile };
}

async function loadSignedOutBootstrap(
  hash: string,
  api: SessionApiDeps,
  signal: AbortSignal,
): Promise<AuthBootstrap> {
  const token = readEmailHash(hash);
  let mode: AuthMode = 'login';
  let purpose = 'register';
  let proofSalt = '';
  let settingPassword = true;
  let requiresPassword = true;
  let inspectError: string | null = null;
  let language: string | undefined;

  if (token) {
    try {
      const info = await api.inspectEmailChallenge({ token, signal });
      proofSalt = info.salt ?? '';
      settingPassword = info.settingPassword !== false;
      requiresPassword = info.requiresPassword !== false;
      purpose = info.purpose ?? 'register';
      language = info.language;
      mode = 'complete';
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      inspectError = errorMessage(error);
      mode = 'login';
    }
  }

  let telegramAvailable = false;
  try {
    const options = await api.getAuthOptions({ signal });
    telegramAvailable = Boolean(options.telegram);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    /* Keep email login available if Telegram options cannot be loaded. */
  }

  return {
    token,
    mode,
    purpose,
    proofSalt,
    settingPassword,
    requiresPassword,
    inspectError,
    telegramAvailable,
    language,
  };
}

async function persistDefaultTimeZone(
  profile: Profile,
  api: SessionApiDeps,
  signal: AbortSignal,
): Promise<{ profile: Profile; timeZone: string }> {
  const timeZone = profile.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (profile.time_zone) {
    return { profile, timeZone };
  }
  try {
    const updated = await api.updateProfile({ timeZone, expectedAccount: profile.id, signal });
    return { profile: updated, timeZone };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return { profile, timeZone };
  }
}

interface DeepLinkResolution {
  resolvedEvent: Activity | null;
  missingEventId: string | null;
  fromCache: boolean;
}

async function resolveDeepLinkEvent(
  url: URL,
  profileId: string,
  sameAccount: boolean,
  cachedEventsById: ReadonlyMap<string, Activity>,
  api: SessionApiDeps,
  signal: AbortSignal,
): Promise<DeepLinkResolution> {
  if (url.searchParams.get('screen') !== 'event') {
    return { resolvedEvent: null, missingEventId: null, fromCache: false };
  }
  const id = url.searchParams.get('event') || '';
  if (!id) {
    return { resolvedEvent: null, missingEventId: null, fromCache: false };
  }
  if (sameAccount) {
    const cached = cachedEventsById.get(id);
    if (cached && cached.user_id === profileId) {
      return { resolvedEvent: cached, missingEventId: null, fromCache: true };
    }
  }
  const fetched = await api.getEventById({ id, expectedAccount: profileId, signal });
  return fetched
    ? { resolvedEvent: fetched, missingEventId: null, fromCache: false }
    : { resolvedEvent: null, missingEventId: id, fromCache: false };
}

async function reconcileDeepLinkEvent(
  initial: DeepLinkResolution,
  overviewChanged: boolean,
  profileId: string,
  api: SessionApiDeps,
  signal: AbortSignal,
): Promise<{ resolvedEvent: Activity | null; missingEventId: string | null }> {
  if (!initial.fromCache || !initial.resolvedEvent || !overviewChanged) {
    return { resolvedEvent: initial.resolvedEvent, missingEventId: initial.missingEventId };
  }
  const refreshed = await api.getEventById({
    id: initial.resolvedEvent.id,
    expectedAccount: profileId,
    signal,
  });
  return refreshed
    ? { resolvedEvent: refreshed, missingEventId: null }
    : { resolvedEvent: null, missingEventId: initial.resolvedEvent.id };
}

async function resolveOverviewForUrl(params: {
  url: URL;
  targetMonth: string;
  profileId: string;
  overviewTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  signal: AbortSignal;
}) {
  const first = await params.api.getCalendarOverview({
    month: params.targetMonth,
    expectedAccount: params.profileId,
    etag: params.overviewTag,
    signal: params.signal,
  });
  if (!params.isInitialBoot || hasExplicitRoute(params.url) || !first.changed) {
    return { overviewMonth: params.targetMonth, overviewResult: first, redirectMonth: null };
  }
  const lastMonth = first.data.months.at(-1);
  if (!lastMonth || first.data.months.includes(params.targetMonth)) {
    return { overviewMonth: params.targetMonth, overviewResult: first, redirectMonth: null };
  }
  const latest = await params.api.getCalendarOverview({
    month: lastMonth,
    expectedAccount: params.profileId,
    signal: params.signal,
  });
  return { overviewMonth: lastMonth, overviewResult: latest, redirectMonth: lastMonth };
}

async function loadInitialWindowEvents(params: {
  eventWindow: EventWindow | null;
  sameAccount: boolean;
  eventsWindowKey: string | null;
  eventsTag: string | null;
  overviewResult: ConditionalResult<CalendarOverview>;
  overviewSnapshot: number | null;
  profileId: string;
  api: SessionApiDeps;
  signal: AbortSignal;
}): Promise<ConditionalResult<ActivityPage> | null> {
  if (!params.eventWindow) {
    return null;
  }
  const canUseEventsTag =
    params.sameAccount &&
    params.eventsWindowKey === params.eventWindow.key &&
    !params.overviewResult.changed
      ? params.eventsTag
      : null;
  const pageResult = await params.api.getEventsPage({
    from: params.eventWindow.from,
    to: params.eventWindow.to,
    expectedAccount: params.profileId,
    etag: canUseEventsTag,
    signal: params.signal,
  });
  const overviewSnap = params.overviewResult.changed
    ? params.overviewResult.data.snapshot
    : params.overviewSnapshot;
  if (pageResult.changed && overviewSnap !== null && pageResult.data.snapshot !== overviewSnap) {
    throw new CalendarChanged();
  }
  return pageResult;
}

function resolvePreviewLanguage(url: URL): string | null {
  const raw = url.searchParams.get('lang');
  return raw && isSupportedLanguage(raw) ? raw : null;
}

function parseInitialRoute(
  url: URL,
  deepLink: DeepLinkResolution,
  timeZone: string,
  nowMs: number,
) {
  const lookup = deepLink.resolvedEvent
    ? new Map([[deepLink.resolvedEvent.id, deepLink.resolvedEvent]])
    : new Map();
  const missing = deepLink.missingEventId ? new Set([deepLink.missingEventId]) : undefined;
  return parseRoute(url, lookup, {
    now: todayInTimeZone(timeZone, new Date(nowMs)),
    missingEventIds: missing,
  });
}

async function loadAuthenticatedSnapshot(params: {
  calendar: CalendarStore;
  expectedUserId: string | null;
  guideTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  env: SessionEnvironment;
  signal: AbortSignal;
}): Promise<AuthenticatedSnapshot> {
  const fetchedProfile = await params.api.getProfile({ signal: params.signal });
  if (params.expectedUserId !== null && fetchedProfile.id !== params.expectedUserId) {
    throw new AccountChanged();
  }
  const { profile, timeZone } = await persistDefaultTimeZone(
    fetchedProfile,
    params.api,
    params.signal,
  );
  const sameAccount = params.expectedUserId === profile.id;
  const cache = params.calendar.getCacheSnapshot();
  const url = params.env.getUrl();
  const initialDeepLink = await resolveDeepLinkEvent(
    url,
    profile.id,
    sameAccount,
    cache.eventsById,
    params.api,
    params.signal,
  );
  const route = parseInitialRoute(url, initialDeepLink, timeZone, params.env.now());
  const requestedMonth = visibleMonthForRoute(route);
  const overviewTag =
    sameAccount && cache.overviewMonth === requestedMonth ? cache.overviewTag : null;
  const [overviewData, guideResult] = await Promise.all([
    resolveOverviewForUrl({
      url,
      targetMonth: requestedMonth,
      profileId: profile.id,
      overviewTag,
      isInitialBoot: params.isInitialBoot,
      api: params.api,
      signal: params.signal,
    }),
    params.api.getScoringGuide({
      expectedAccount: profile.id,
      etag: sameAccount ? params.guideTag : null,
      signal: params.signal,
    }),
  ]);
  const { resolvedEvent, missingEventId } = await reconcileDeepLinkEvent(
    initialDeepLink,
    overviewData.overviewResult.changed,
    profile.id,
    params.api,
    params.signal,
  );
  const eventWindow = overviewData.redirectMonth ? null : eventWindowForRoute(route);
  const eventWindowResult = await loadInitialWindowEvents({
    eventWindow,
    sameAccount,
    eventsWindowKey: cache.eventsWindowKey,
    eventsTag: cache.eventsTag,
    overviewResult: overviewData.overviewResult,
    overviewSnapshot: cache.overviewSnapshot,
    profileId: profile.id,
    api: params.api,
    signal: params.signal,
  });
  const preview = resolvePreviewLanguage(url);
  return {
    kind: 'authenticated',
    profile,
    timeZone,
    language: preview ?? profile.language,
    previewLanguage: Boolean(preview),
    overviewMonth: overviewData.overviewMonth,
    overviewResult: overviewData.overviewResult,
    redirectMonth: overviewData.redirectMonth,
    guideResult,
    eventWindow,
    eventWindowResult,
    resolvedEvent,
    missingEventId,
  };
}

async function fetchSessionSnapshot(params: {
  calendar: CalendarStore;
  expectedUserId: string | null;
  guideTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  env: SessionEnvironment;
  signal: AbortSignal;
}): Promise<SessionLoadResult> {
  if (readEmailHash(params.env.getHash()) !== null) {
    return {
      kind: 'signed_out',
      bootstrap: await loadSignedOutBootstrap(params.env.getHash(), params.api, params.signal),
    };
  }
  try {
    return await loadAuthenticatedSnapshot(params);
  } catch (error) {
    if (isUnauthorizedError(error)) {
      return {
        kind: 'signed_out',
        bootstrap: await loadSignedOutBootstrap(params.env.getHash(), params.api, params.signal),
      };
    }
    if (isConflictError(error)) {
      throw new AccountChanged();
    }
    if (error instanceof ApiError) {
      return { kind: 'http_error', copy: 'Could not load activities.' };
    }
    throw error;
  }
}

export class SessionStore {
  readonly phase = signal<AppPhase>('loading');
  readonly connectionError = signal('Loading your calendar…');
  readonly syncError = signal<string | null>(null);
  readonly profile = signal<Profile | null>(null);
  readonly scoringGuide = signal<Guide>({ notes: '', rules: [] });
  readonly currentDay = signal(iso(today()));
  readonly authSessionKey = signal(0);
  readonly authBootstrap = signal<AuthBootstrap | null>(null);
  readonly oauthRequest = signal<OAuthRequest | null>(null);
  readonly bootSettled = signal(false);
  readonly snapshotVersion = signal(0);
  readonly language = computed<string>(() => getLanguage());
  readonly compact = signal<boolean>(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 760px)').matches
      : false,
  );
  readonly monthPickerOpen = signal(false);
  readonly settingsOpen = signal(false);
  readonly connectionsOpen = signal(false);
  readonly refreshing = signal(false);
  readonly signingOut = signal(false);

  readonly isAuthenticated = computed(() => this.phase.value === 'authenticated');
  readonly accountId = computed(() => this.profile.value?.id ?? null);

  clearEmailBootstrapToken = () => {
    const bootstrap = this.authBootstrap.peek();
    if (bootstrap && bootstrap.token !== null) {
      this.authBootstrap.value = { ...bootstrap, token: null };
    }
  };

  private readonly calendar: CalendarStore;
  private readonly api: SessionApiDeps;
  private readonly env: SessionEnvironment;
  private generation = 0;
  private controller: AbortController | null = null;
  private signOutController: AbortController | null = null;
  private signOutPromise: Promise<void> | null = null;
  private guideTag: string | null = null;
  private userId: string | null = null;
  private lastRefreshAt = 0;
  private oauthShown = false;

  constructor(
    calendar: CalendarStore,
    api: SessionApiDeps = defaultApi,
    env: SessionEnvironment = defaultEnv,
  ) {
    this.calendar = calendar;
    this.api = api;
    this.env = env;
  }

  isRefreshing(): boolean {
    return this.refreshing.peek() || this.signingOut.peek();
  }

  private clearSessionCache() {
    this.calendar.clearTags();
    this.guideTag = null;
    this.userId = null;
    this.oauthShown = false;
  }

  private clearPrivateState() {
    this.calendar.reset();
    this.profile.value = null;
    this.scoringGuide.value = { notes: '', rules: [] };
    this.oauthRequest.value = null;
    this.authBootstrap.value = null;
    this.settingsOpen.value = false;
    this.connectionsOpen.value = false;
    this.monthPickerOpen.value = false;
  }

  private commitSignedOut(bootstrap: AuthBootstrap) {
    this.lastRefreshAt = this.env.now();
    const currentBootstrap = this.authBootstrap.peek();
    const stayingSignedOut =
      this.phase.peek() === 'signed_out' &&
      currentBootstrap !== null &&
      currentBootstrap.token === bootstrap.token;
    if (stayingSignedOut) {
      this.connectionError.value = '';
      if (currentBootstrap.telegramAvailable !== bootstrap.telegramAvailable) {
        this.authBootstrap.value = {
          ...currentBootstrap,
          telegramAvailable: bootstrap.telegramAvailable,
        };
      }
      this.bootSettled.value = true;
      return;
    }
    if (bootstrap.language !== undefined) {
      setLanguage(bootstrap.language);
    }
    this.clearSessionCache();
    batch(() => {
      this.clearPrivateState();
      this.phase.value = 'signed_out';
      this.syncError.value = null;
      this.authBootstrap.value = bootstrap;
      this.authSessionKey.value = this.authSessionKey.peek() + 1;
      this.bootSettled.value = true;
    });
  }

  private commitError(copy: string, resetSession = false, preserveSignedOut = false) {
    if (preserveSignedOut && !resetSession && this.phase.peek() === 'signed_out') {
      this.connectionError.value = copy;
      this.lastRefreshAt = this.env.now();
      this.bootSettled.value = true;
      return;
    }
    if (resetSession) {
      this.clearSessionCache();
    }
    batch(() => {
      if (resetSession) {
        this.clearPrivateState();
        this.syncError.value = null;
        this.connectionError.value = copy;
        this.phase.value = 'error';
      } else if (this.phase.peek() === 'authenticated') {
        this.syncError.value = copy;
      } else {
        this.connectionError.value = copy;
        this.phase.value = 'error';
      }
      this.bootSettled.value = true;
    });
  }

  private commitAuthenticated(result: AuthenticatedSnapshot) {
    setCalendarTimeZone(result.timeZone);
    if (result.language !== getLanguage()) {
      setLanguage(result.language, { persist: !result.previewLanguage });
    }
    const wasAuthenticated = this.phase.peek() === 'authenticated';
    const currentProfile = this.profile.peek();
    const switchedAccount = currentProfile !== null && currentProfile.id !== result.profile.id;
    if (result.guideResult.changed) {
      this.guideTag = result.guideResult.etag;
    }
    this.userId = result.profile.id;
    this.lastRefreshAt = this.env.now();

    let nextOAuth = switchedAccount
      ? null
      : syncOAuthProfile(this.oauthRequest.peek(), result.profile);
    if (!this.oauthShown) {
      const rawOAuth = this.env.getUrl().searchParams.get('oauth');
      if (rawOAuth) {
        this.oauthShown = true;
        nextOAuth = { raw: rawOAuth, profile: result.profile };
      }
    }

    const todayIso = iso(today(new Date(this.env.now())));
    const dayChanged = this.currentDay.peek() !== todayIso;
    const shouldSyncRoute =
      !wasAuthenticated ||
      switchedAccount ||
      result.overviewResult.changed ||
      result.guideResult.changed ||
      Boolean(result.eventWindowResult?.changed) ||
      Boolean(result.resolvedEvent) ||
      Boolean(result.missingEventId) ||
      dayChanged;

    if (!wasAuthenticated && result.redirectMonth) {
      const anchor = new Date(`${result.redirectMonth}-01T00:00:00Z`);
      const currentUrl = this.env.getUrl();
      const target = new URL(
        formatRouteHref({ view: 'month', anchor, screen: 'calendar' }),
        currentUrl,
      );
      const rawLang = currentUrl.searchParams.get('lang');
      if (rawLang && isSupportedLanguage(rawLang)) {
        target.searchParams.set('lang', rawLang);
      }
      this.env.replaceUrl(`${target.pathname}${target.search}${target.hash}`);
    }

    batch(() => {
      this.calendar.applySessionLoad({
        accountId: result.profile.id,
        switchedAccount,
        overviewMonth: result.overviewMonth,
        overviewResult: result.overviewResult,
        redirectMonth: result.redirectMonth,
        eventWindow: result.eventWindow,
        eventWindowResult: result.eventWindowResult,
        resolvedEvent: result.resolvedEvent,
        missingEventId: result.missingEventId,
      });
      this.phase.value = 'authenticated';
      this.syncError.value = null;
      this.profile.value = result.profile;
      this.authBootstrap.value = null;
      if (result.guideResult.changed) {
        this.scoringGuide.value = result.guideResult.data;
      }
      if (shouldSyncRoute) {
        this.currentDay.value = todayIso;
        this.snapshotVersion.value = this.snapshotVersion.peek() + 1;
      }
      this.oauthRequest.value = nextOAuth;
      this.bootSettled.value = true;
    });
  }

  private async runRefreshAttempt(
    attempt: number,
    signal: AbortSignal,
    isCurrent: () => boolean,
    accountChanged: boolean,
    passive: boolean,
  ): Promise<'done' | 'retry-account' | 'retry-calendar'> {
    try {
      const result = await fetchSessionSnapshot({
        calendar: this.calendar,
        expectedUserId: this.userId,
        guideTag: this.guideTag,
        isInitialBoot: this.phase.peek() !== 'authenticated',
        api: this.api,
        env: this.env,
        signal,
      });
      if (!isCurrent()) {
        return 'done';
      }
      if (result.kind === 'signed_out') {
        this.commitSignedOut(result.bootstrap);
        return 'done';
      }
      if (result.kind === 'http_error') {
        this.commitError(result.copy, accountChanged, passive);
        return 'done';
      }
      this.commitAuthenticated(result);
      return 'done';
    } catch (error) {
      if (!isCurrent()) {
        return 'done';
      }
      if (error instanceof AccountChanged && attempt === 0) {
        this.clearSessionCache();
        return 'retry-account';
      }
      if (error instanceof CalendarChanged && attempt === 0) {
        this.calendar.clearTags();
        return 'retry-calendar';
      }
      this.commitError(
        'Could not connect to the server.',
        accountChanged || error instanceof AccountChanged,
        passive,
      );
      return 'done';
    }
  }

  refresh = async ({ passive = false } = {}) => {
    if (this.signOutPromise) {
      return;
    }
    if (passive && this.controller) {
      return;
    }
    this.controller?.abort();
    this.calendar.abortPending();
    const activeController = new AbortController();
    const currentGen = ++this.generation;
    this.controller = activeController;
    this.refreshing.value = true;
    const isCurrent = () => currentGen === this.generation && !activeController.signal.aborted;

    try {
      let accountChanged = false;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const outcome = await this.runRefreshAttempt(
          attempt,
          activeController.signal,
          isCurrent,
          accountChanged,
          passive,
        );
        if (outcome === 'done') {
          return;
        }
        if (outcome === 'retry-account') {
          accountChanged = true;
        }
      }
    } finally {
      if (this.controller === activeController) {
        this.controller = null;
        this.refreshing.value = false;
      }
    }
  };

  private async performSignOut(currentGen: number, activeController: AbortController) {
    try {
      await this.api.logoutSession({ signal: activeController.signal });
      if (currentGen !== this.generation || activeController.signal.aborted) {
        return;
      }
      this.clearSessionCache();
      batch(() => {
        this.clearPrivateState();
        this.phase.value = 'signed_out';
        this.syncError.value = null;
      });
      this.env.reloadPage();
    } finally {
      if (this.signOutController === activeController) {
        this.signOutController = null;
        this.signOutPromise = null;
        this.signingOut.value = false;
      }
    }
  }

  signOut = (): Promise<void> => {
    if (this.signOutPromise) {
      return this.signOutPromise;
    }
    const currentGen = ++this.generation;
    this.controller?.abort();
    this.controller = null;
    this.refreshing.value = false;
    this.calendar.abortPending();
    const activeController = new AbortController();
    this.signOutController = activeController;
    this.signingOut.value = true;
    const activePromise = this.performSignOut(currentGen, activeController);
    if (this.signOutController === activeController) {
      this.signOutPromise = activePromise;
    }
    return activePromise;
  };

  setProfile: ProfileSetter = (update) => {
    const current = this.profile.peek();
    if (!current) {
      return;
    }
    const next = typeof update === 'function' ? update(current) : update;
    if (current.id !== next.id) {
      return;
    }
    const nextOAuth = syncOAuthProfile(this.oauthRequest.peek(), next);
    batch(() => {
      this.profile.value = next;
      if (nextOAuth !== this.oauthRequest.peek()) {
        this.oauthRequest.value = nextOAuth;
      }
    });
  };

  closeOAuth = () => {
    this.oauthRequest.value = null;
    const url = this.env.getUrl();
    if (url.searchParams.has('oauth')) {
      url.searchParams.delete('oauth');
      this.env.replaceUrl(`${url.pathname}${url.search}${url.hash}`);
    }
  };

  setSyncError = (copy: string | null) => {
    this.syncError.value = copy;
  };

  setMonthPickerOpen = (open: boolean) => {
    this.monthPickerOpen.value = open;
  };

  setSettingsOpen = (open: boolean) => {
    this.settingsOpen.value = open;
  };

  setConnectionsOpen = (open: boolean) => {
    this.connectionsOpen.value = open;
  };

  bumpSnapshotVersion = () => {
    this.snapshotVersion.value = this.snapshotVersion.peek() + 1;
  };

  mountBrowserListeners = (): (() => void) => {
    void this.refresh();
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible' && this.env.now() - this.lastRefreshAt > 1000) {
        void this.refresh({ passive: true });
      }
    };
    const onHashChange = () => {
      if (readEmailHash(this.env.getHash()) !== null) {
        void this.refresh();
      }
    };
    const query = window.matchMedia('(max-width: 760px)');
    const onMediaChange = () => {
      this.compact.value = query.matches;
    };
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('hashchange', onHashChange);
    query.addEventListener('change', onMediaChange);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('hashchange', onHashChange);
      query.removeEventListener('change', onMediaChange);
      this.generation += 1;
      this.controller?.abort();
      this.controller = null;
      this.refreshing.value = false;
      this.signOutController?.abort();
      this.signOutController = null;
      this.signOutPromise = null;
      this.signingOut.value = false;
      this.calendar.abortPending();
    };
  };
}

export function createSessionStore(
  calendar: CalendarStore,
  api?: SessionApiDeps,
  env?: SessionEnvironment,
): SessionStore {
  return new SessionStore(calendar, api, env);
}
