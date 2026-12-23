import { clearGuideStorage } from './guide-storage.js';
import {
  readEmailHash,
  fetchSessionSnapshot,
  type AuthenticatedSnapshot,
} from './session-snapshot.js';
import { TransientUi } from './transient-ui.js';
import { matchAppPath } from '../../shared/app-routes.js';
import { batch, computed, signal } from '@preact/signals';
import { getProfile, updateProfile, type Profile } from '../api/account.js';
import { AccountScope, AccountChanged, syncOAuthProfile } from './account-scope.js';
import { getAuthOptions, inspectEmailChallenge, logoutSession } from '../api/auth.js';
import { CalendarChanged } from './calendar-snapshot.js';
import { getScoringGuide } from '../api/guide.js';
import { calendarFormat } from '../calendar/preferences.js';
import { iso, setCalendarTimeZone, today } from '../calendar/model.js';
import { getLanguage, setLanguage } from '../i18n/register.js';
import type { CalendarStore } from './calendar-store.js';

export type AppPhase = 'loading' | 'signed_out' | 'authenticated' | 'error';
export type AuthMode = 'login' | 'register' | 'forgot' | 'complete' | 'waiting';
type ProfileUpdate = Profile | ((current: Profile) => Profile);
export type ProfileSetter = (update: ProfileUpdate) => void;

export interface AuthBootstrap {
  confirmWhatsApp?: boolean;
  landingChannel?: 'telegram' | 'discord' | 'whatsapp';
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

export class SessionStore {
  readonly phase = signal<AppPhase>('loading');
  readonly connectionError = signal('Loading your calendar…');
  readonly syncError = signal<string | null>(null);
  readonly authSessionKey = signal(0);
  readonly authBootstrap = signal<AuthBootstrap | null>(null);
  readonly bootSettled = signal(false);
  readonly snapshotVersion = signal(0);
  readonly language = computed<string>(() => getLanguage());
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

  private readonly ui = new TransientUi();
  readonly compact = this.ui.compact;
  readonly settingsOpen = this.ui.settingsOpen;
  readonly monthPickerOpen = this.ui.monthPickerOpen;
  private readonly account: AccountScope;
  readonly profile: AccountScope['profile'];
  readonly preferenceError: AccountScope['preferenceError'];
  readonly currentDay: AccountScope['currentDay'];
  readonly scoringGuide: AccountScope['scoringGuide'];
  readonly oauthRequest: AccountScope['oauthRequest'];
  readonly setProfile: ProfileSetter;
  readonly saveProfile: AccountScope['saveProfile'];
  readonly runProfileOperation: AccountScope['runProfileOperation'];
  private readonly api: SessionApiDeps;
  private readonly env: SessionEnvironment;
  private generation = 0;
  private controller: AbortController | null = null;
  private signOutController: AbortController | null = null;
  private signOutPromise: Promise<void> | null = null;
  private lastRefreshAt = 0;
  private oauthShown = false;
  private discordPolling = false;

  constructor(
    calendar: CalendarStore,
    api: SessionApiDeps = defaultApi,
    env: SessionEnvironment = defaultEnv,
  ) {
    const scope = new AccountScope(calendar, api, env.now, () => this.signingOut.peek());
    this.account = scope;
    this.profile = scope.profile;
    this.preferenceError = scope.preferenceError;
    this.currentDay = scope.currentDay;
    this.scoringGuide = scope.scoringGuide;
    this.oauthRequest = scope.oauthRequest;
    this.setProfile = scope.setProfile;
    this.saveProfile = scope.saveProfile;
    this.runProfileOperation = scope.runProfileOperation;
    this.api = api;
    this.env = env;
  }

  isRefreshing(): boolean {
    return this.refreshing.peek() || this.signingOut.peek();
  }

  private clearSessionCache() {
    this.account.invalidate();
    this.oauthShown = false;
  }

  private clearPrivateState() {
    this.account.clear();
    this.authBootstrap.value = null;
    this.ui.reset();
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
    // Opening an email confirmation also shows the signed-out screen, but
    // the same account will return after confirmation.
    if (!bootstrap.token) {
      clearGuideStorage();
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
      this.account.userId === result.profile.id && currentProfile ? currentProfile : result.profile;
    const language = result.previewLanguage ?? profile.language;
    setCalendarTimeZone(profile.time_zone ?? result.timeZone);
    if (language !== getLanguage()) {
      setLanguage(language, { persist: !result.previewLanguage });
    }
    const wasAuthenticated = this.phase.peek() === 'authenticated';
    const switchedAccount = currentProfile !== null && currentProfile.id !== profile.id;
    if (result.guideResult.changed) {
      this.account.guideTag = result.guideResult.etag;
    }
    this.account.userId = profile.id;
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
      if (!wasAuthenticated || switchedAccount) {
        this.ui.reset();
      }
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
        calendar: this.account.calendar,
        expectedUserId: this.account.userId,
        readProfile: this.account.readProfile,
        guideTag: this.account.guideTag,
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
    this.account.calendar.abortPending();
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
      clearGuideStorage();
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
    const activeController = new AbortController();
    this.signOutController = activeController;
    this.account.abortPending();
    this.signingOut.value = true;
    const activePromise = this.performSignOut(currentGen, activeController);
    if (this.signOutController === activeController) {
      this.signOutPromise = activePromise;
    }
    return activePromise;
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
    const stopViewport = this.ui.observeViewport();
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('hashchange', onHashChange);
      stopViewport();
      this.generation += 1;
      this.account.abortPending();
      this.controller?.abort();
      this.controller = null;
      this.refreshing.value = false;
      this.signOutController?.abort();
      this.signOutController = null;
      this.signOutPromise = null;
      this.signingOut.value = false;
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
