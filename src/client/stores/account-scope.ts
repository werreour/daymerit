import { accountApprovals, type ApprovalCoordinator } from '../api/approval.js';
import type { OAuthRequest, ProfileSetter, SessionApiDeps } from './session-store.js';
import { batch, signal } from '@preact/signals';
import type { Guide } from '../../shared/schemas.js';
import { updateProfile, type Profile } from '../api/account.js';
import { isConflictError, isUnauthorizedError } from '../api/transport.js';
import { browserTimeZone, initialCalendarFormat, calendarFormat } from '../calendar/preferences.js';
import { iso, setCalendarTimeZone, today } from '../calendar/model.js';
import { getLanguage, setLanguage } from '../i18n/register.js';
import type { CalendarStore } from './calendar-store.js';

export class AccountChanged extends Error {}
export type ReadProfile = (
  expected: string | null,
  signal: AbortSignal,
) => ReturnType<typeof persistCalendarDefaults>;

export function syncOAuthProfile(
  current: OAuthRequest | null,
  profile: Profile,
): OAuthRequest | null {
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
      ...(initializeFormat ? { calendarFormat: initialCalendarFormat() } : {}),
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

// A changed identity invalidates in-flight work before another profile can be installed.
export class AccountScope {
  constructor(
    readonly calendar: CalendarStore,
    private readonly api: SessionApiDeps,
    private readonly now: () => number,
    private readonly signingOut: () => boolean,
    private readonly approvals: ApprovalCoordinator = accountApprovals,
  ) {}
  // A background refresh cannot undo a failed preferences save.
  readonly preferenceError = signal<string | null>(null);
  readonly profile = signal<Profile | null>(null);
  readonly scoringGuide = signal<Guide>({ notes: '', rules: [] });
  readonly currentDay = signal(iso(today()));
  readonly oauthRequest = signal<OAuthRequest | null>(null);
  guideTag: string | null = null;
  userId: string | null = null;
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
      if (this.userId !== accountId || this.signingOut()) {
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

  readProfile: ReadProfile = (expected, signal) =>
    this.enqueueProfile(async () => {
      signal.throwIfAborted();
      const fetched = await this.api.getProfile({ signal }).catch((error: unknown) => {
        // A 401 is expected during signed-out focus checks. Keep the pending
        // messenger sign-in alive until a previously bound account is lost.
        if (
          expected !== null &&
          !signal.aborted &&
          (isUnauthorizedError(error) || isConflictError(error))
        ) {
          this.abortPending();
        }
        throw error;
      });
      signal.throwIfAborted();
      if (expected !== null && fetched.id !== expected) {
        this.abortPending();
        throw new AccountChanged();
      }
      const result = await persistCalendarDefaults(fetched, this.api, signal);
      signal.throwIfAborted();
      if (expected !== null) {
        this.setProfile(result.profile);
      }
      return result;
    });

  abortPending() {
    this.calendar.abortPending();
    this.approvals.reset();
    this.preferenceError.value = null;
    this.profileScope.abort();
    this.profileScope = new AbortController();
    this.profileTail = null;
  }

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
        this.currentDay.value = iso(today(new Date(this.now())));
      }
      calendarFormat.value = next.calendar_format ?? null;
      if (nextOAuth !== this.oauthRequest.peek()) {
        this.oauthRequest.value = nextOAuth;
      }
    });
  };

  invalidate() {
    this.abortPending();
    this.guideTag = null;
    this.userId = null;
    this.calendar.invalidateScope();
  }

  clear() {
    this.calendar.reset();
    this.profile.value = null;
    calendarFormat.value = null;
    setCalendarTimeZone(browserTimeZone() || 'UTC');
    this.scoringGuide.value = { notes: '', rules: [] };
    this.oauthRequest.value = null;
  }
}
