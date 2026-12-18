import { matchAppPath } from '../../shared/app-routes.js';
import { batch, computed, signal } from '@preact/signals';
import { isSupportedLanguage } from '../../shared/i18n/languages.js';
import type { Guide } from '../../shared/schemas.js';
import { getProfile, updateProfile, type Profile } from '../api/account.js';
import { pendingApproval } from '../api/approval.js';
import { getAuthOptions, inspectEmailChallenge, logoutSession } from '../api/auth.js';
import { CalendarChanged } from './calendar-snapshot.js';
import { getScoringGuide } from '../api/guide.js';
import {
  ApiError,
  errorMessage,
  isConflictError,
  isUnauthorizedError,
  type ConditionalResult,
} from '../api/transport.js';
import { browserTimeZone, browserCalendarFormat, calendarFormat } from '../calendar/preferences.js';
import { iso, setCalendarTimeZone, today } from '../calendar/model.js';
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
  discordAvailable?: boolean;
  whatsappAvailable?: boolean;
  agreementId?: string;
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
type ReadProfile = (
  expected: string | null,
  signal: AbortSignal,
) => ReturnType<typeof persistCalendarDefaults>;

interface AuthenticatedSnapshot {
  kind: 'authenticated';
  profile: Profile;
  timeZone: string;
  previewLanguage: string | null;
  calendar: Awaited<ReturnType<CalendarStore['prepareSessionLoad']>>;
  guideResult: ConditionalResult<Guide>;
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

  if (token === '') {
    inspectError = 'This link is invalid or has expired.';
  } else if (token) {
    try {
      const info = await api.inspectEmailChallenge({ token, signal });
      proofSalt = info.salt;
      settingPassword = info.settingPassword;
      requiresPassword = info.requiresPassword !== false;
      purpose = info.purpose;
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

  let agreementId: string | undefined;
  let telegramAvailable = false;
  let discordAvailable = false;
  let whatsappAvailable = false;
  try {
    const options = await api.getAuthOptions({ signal });
    telegramAvailable = Boolean(options.telegram);
    discordAvailable = Boolean(options.discord);
    whatsappAvailable = Boolean(options.whatsapp);
    agreementId = mode !== 'complete' ? options.agreementId : undefined;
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
    ...(discordAvailable ? { discordAvailable } : {}),
    ...(whatsappAvailable ? { whatsappAvailable } : {}),
    ...(agreementId ? { agreementId } : {}),
    language,
  };
}

async function persistCalendarDefaults(
  profile: Profile,
  api: SessionApiDeps,
  signal: AbortSignal,
): Promise<{ profile: Profile; timeZone: string }> {
  // UTC can render the grid on a browser without zone information. Never persist that guess.
  const detectedZone = profile.time_zone ?? browserTimeZone();
  const timeZone = detectedZone || 'UTC';
  // An absent field indicates a server predating calendar preferences.
  const initializeFormat = profile.calendar_format === null;
  if ((profile.time_zone || !detectedZone) && !initializeFormat) {
    return { profile, timeZone };
  }
  try {
    const updated = await api.updateProfile({
      ...(!profile.time_zone && detectedZone ? { timeZone } : {}),
      ...(initializeFormat ? { calendarFormat: browserCalendarFormat() } : {}),
      initializeCalendar: true,
      expectedAccount: profile.id,
      signal,
    });
    return { profile: updated, timeZone: updated.time_zone ?? timeZone };
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return { profile, timeZone };
  }
}

function resolvePreviewLanguage(url: URL): string | null {
  const raw = url.searchParams.get('lang');
  return raw && isSupportedLanguage(raw) ? raw : null;
}

async function loadAuthenticatedSnapshot(params: {
  calendar: CalendarStore;
  expectedUserId: string | null;
  readProfile: ReadProfile;
  guideTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  env: SessionEnvironment;
  signal: AbortSignal;
}): Promise<AuthenticatedSnapshot> {
  const { profile, timeZone } = await params.readProfile(params.expectedUserId, params.signal);
  const sameAccount = params.expectedUserId === profile.id;
  const url = params.env.getUrl();
  const [calendar, guideResult] = await Promise.all([
    params.calendar.prepareSessionLoad({
      url,
      profileId: profile.id,
      weekStart: profile.calendar_format?.weekStart,
      timeZone,
      nowMs: params.env.now(),
      isInitialBoot: params.isInitialBoot,
      signal: params.signal,
    }),
    params.api.getScoringGuide({
      expectedAccount: profile.id,
      etag: sameAccount ? params.guideTag : null,
      signal: params.signal,
    }),
  ]);
  const preview = resolvePreviewLanguage(url);
  return {
    kind: 'authenticated',
    profile,
    timeZone,
    previewLanguage: preview,
    calendar,
    guideResult,
  };
}

async function fetchSessionSnapshot(params: {
  calendar: CalendarStore;
  expectedUserId: string | null;
  readProfile: ReadProfile;
  guideTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  env: SessionEnvironment;
  signal: AbortSignal;
}): Promise<SessionLoadResult> {
  const originalHash = params.env.getHash();
  let emailBootstrap: AuthBootstrap | undefined;
  if (readEmailHash(originalHash) !== null) {
    const target = params.env.getUrl();
    const fragment = new URLSearchParams(originalHash.slice(1));
    fragment.delete('email');
    target.hash = fragment.toString();
    params.env.replaceUrl(`${target.pathname}${target.search}${target.hash}`);
    emailBootstrap = await loadSignedOutBootstrap(originalHash, params.api, params.signal);
    if (!emailBootstrap.inspectError) {
      return { kind: 'signed_out', bootstrap: emailBootstrap };
    }
    emailBootstrap.token = null;
  }
  try {
    return await loadAuthenticatedSnapshot(params);
  } catch (error) {
    if (isUnauthorizedError(error)) {
      return {
        kind: 'signed_out',
        bootstrap: emailBootstrap ?? (await loadSignedOutBootstrap('', params.api, params.signal)),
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
  // A background refresh cannot undo a failed preferences save.
  readonly preferenceError = signal<string | null>(null);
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
  private discordPolling = false;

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

  private profileScope = new AbortController();
  private profileTail: Promise<void> | null = null;

  private enqueueProfile<T>(task: () => Promise<T>): Promise<T> {
    const scope = this.profileScope.signal;
    const run = async () => {
      scope.throwIfAborted();
      const value = await task();
      scope.throwIfAborted();
      return value;
    };
    const result = this.profileTail ? this.profileTail.then(run) : run();
    const tail = result.then(
      () => {},
      () => {},
    );
    this.profileTail = tail;
    void tail.then(() => {
      if (this.profileTail === tail) {
        this.profileTail = null;
      }
    });
    return result;
  }

  runProfileOperation = <T>(
    accountId: string,
    signal: AbortSignal | undefined,
    task: (signal: AbortSignal) => Promise<T>,
  ) => {
    const scope = this.profileScope.signal;
    return this.enqueueProfile(() => {
      const active = signal ? AbortSignal.any([signal, scope]) : scope;
      active.throwIfAborted();
      if (this.userId !== accountId || this.signingOut.peek()) {
        throw new DOMException('Session changed.', 'AbortError');
      }
      return task(active);
    });
  };

  saveProfile = (params: Parameters<typeof updateProfile>[0]) =>
    this.runProfileOperation(params.expectedAccount, params.signal, async (signal) => {
      const updated = await this.api.updateProfile({ ...params, signal });
      signal.throwIfAborted();
      if (updated.id !== params.expectedAccount) {
        throw new AccountChanged();
      }
      this.setProfile((current) => ({
        ...current,
        ...(params.target ? { target: updated.target } : {}),
        ...(params.voiceLanguage !== undefined
          ? { voice_language: updated.voice_language ?? null }
          : {}),
        ...(params.language ? { language: updated.language } : {}),
        ...(params.theme ? { theme: updated.theme } : {}),
        ...(params.calendarFormat ? { calendar_format: updated.calendar_format } : {}),
        ...(params.timeZone ? { time_zone: updated.time_zone } : {}),
      }));
      if (params.language && getLanguage() !== updated.language) {
        setLanguage(updated.language);
      }
    });

  private readProfile: ReadProfile = (expected, signal) =>
    this.enqueueProfile(async () => {
      signal.throwIfAborted();
      const fetched = await this.api.getProfile({ signal }).catch((error: unknown) => {
        if (!signal.aborted && (isUnauthorizedError(error) || isConflictError(error))) {
          this.resetProfileQueue();
        }
        throw error;
      });
      signal.throwIfAborted();
      if (expected !== null && fetched.id !== expected) {
        this.resetProfileQueue();
        throw new AccountChanged();
      }
      const result = await persistCalendarDefaults(fetched, this.api, signal);
      signal.throwIfAborted();
      if (expected !== null) {
        this.setProfile(result.profile);
      }
      return result;
    });

  private resetProfileQueue() {
    this.preferenceError.value = null;
    this.profileScope.abort();
    this.profileScope = new AbortController();
    this.profileTail = null;
  }

  private clearSessionCache() {
    pendingApproval.peek()?.cancel();
    this.resetProfileQueue();
    this.guideTag = null;
    this.userId = null;
    this.oauthShown = false;
  }

  private clearPrivateState() {
    this.calendar.reset();
    this.profile.value = null;
    calendarFormat.value = null;
    setCalendarTimeZone(browserTimeZone() || 'UTC');
    this.scoringGuide.value = { notes: '', rules: [] };
    this.oauthRequest.value = null;
    this.authBootstrap.value = null;
    this.settingsOpen.value = false;
    this.connectionsOpen.value = false;
    this.monthPickerOpen.value = false;
  }

  expireAgreement(agreementId: string) {
    const current = this.authBootstrap.peek();
    if (current?.agreementId === agreementId && this.phase.peek() === 'signed_out') {
      const next = { ...current, inspectError: 'This sign-in request has expired.' };
      delete next.agreementId;
      this.commitSignedOut(next);
    }
  }

  private commitSignedOut(bootstrap: AuthBootstrap) {
    this.lastRefreshAt = this.env.now();
    const currentBootstrap = this.authBootstrap.peek();
    const stayingSignedOut =
      this.phase.peek() === 'signed_out' &&
      currentBootstrap !== null &&
      currentBootstrap.agreementId === bootstrap.agreementId &&
      currentBootstrap.token === bootstrap.token;
    if (stayingSignedOut && !bootstrap.inspectError) {
      this.connectionError.value = '';
      if (
        currentBootstrap.telegramAvailable !== bootstrap.telegramAvailable ||
        currentBootstrap.discordAvailable !== bootstrap.discordAvailable ||
        currentBootstrap.whatsappAvailable !== bootstrap.whatsappAvailable
      ) {
        this.authBootstrap.value = {
          ...currentBootstrap,
          telegramAvailable: bootstrap.telegramAvailable,
          discordAvailable: Boolean(bootstrap.discordAvailable),
          whatsappAvailable: Boolean(bootstrap.whatsappAvailable),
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
    // A queued mutation may already have committed while calendar data was loading.
    const currentProfile = this.profile.peek();
    const profile =
      this.userId === result.profile.id && currentProfile ? currentProfile : result.profile;
    const language = result.previewLanguage ?? profile.language;
    setCalendarTimeZone(profile.time_zone ?? result.timeZone);
    if (language !== getLanguage()) {
      setLanguage(language, { persist: !result.previewLanguage });
    }
    const wasAuthenticated = this.phase.peek() === 'authenticated';
    const switchedAccount = currentProfile !== null && currentProfile.id !== profile.id;
    if (result.guideResult.changed) {
      this.guideTag = result.guideResult.etag;
    }
    this.userId = profile.id;
    this.lastRefreshAt = this.env.now();

    let nextOAuth = switchedAccount ? null : syncOAuthProfile(this.oauthRequest.peek(), profile);
    if (!this.oauthShown) {
      const rawOAuth = this.env.getUrl().searchParams.get('oauth');
      if (rawOAuth) {
        this.oauthShown = true;
        nextOAuth = { raw: rawOAuth, profile };
      }
    }

    const todayIso = iso(today(new Date(this.env.now())));
    const dayChanged = this.currentDay.peek() !== todayIso;
    const shouldSyncRoute =
      !wasAuthenticated ||
      switchedAccount ||
      result.calendar.changed ||
      result.guideResult.changed ||
      dayChanged;

    if (!wasAuthenticated && result.calendar.redirectMonth) {
      const currentUrl = this.env.getUrl();
      currentUrl.pathname = `/month/${result.calendar.redirectMonth}`;
      this.env.replaceUrl(`${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
    }

    batch(() => {
      calendarFormat.value = profile.calendar_format ?? null;
      result.calendar.apply();
      this.phase.value = 'authenticated';
      this.syncError.value = null;
      this.profile.value = profile;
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
  ): Promise<'done' | 'retry-account' | 'retry-snapshot'> {
    try {
      const result = await fetchSessionSnapshot({
        calendar: this.calendar,
        expectedUserId: this.userId,
        readProfile: this.readProfile,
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
      if (error instanceof CalendarChanged && attempt === 0) {
        // Reconfirm the account before restarting the entire interrupted snapshot.
        return 'retry-snapshot';
      }
      if (error instanceof AccountChanged && attempt === 0) {
        this.clearSessionCache();
        this.calendar.invalidateScope();
        return 'retry-account';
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
    if (passive && (this.discordPolling || this.controller || this.authBootstrap.peek()?.token)) {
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
    this.resetProfileQueue();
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
      if (next.time_zone && next.time_zone !== current.time_zone) {
        setCalendarTimeZone(next.time_zone);
        this.currentDay.value = iso(today(new Date(this.env.now())));
      }
      calendarFormat.value = next.calendar_format ?? null;
      if (nextOAuth !== this.oauthRequest.peek()) {
        this.oauthRequest.value = nextOAuth;
      }
    });
  };

  // On return from OAuth the poller checks approval immediately. Let it choose the
  // destination before a visibility refresh can mount the signed-in screen.
  deferRefreshForDiscord = () => {
    this.discordPolling = true;
    return () => {
      this.discordPolling = false;
    };
  };

  finishDiscordSignIn = () => {
    const url = this.env.getUrl();
    const route = matchAppPath(url.pathname);
    if (
      route?.kind === 'connections' ||
      (route?.kind === 'connect' && route.channel === 'messengers')
    ) {
      this.env.replaceUrl(`/${url.search}${url.hash}`);
    }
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
      this.resetProfileQueue();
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
