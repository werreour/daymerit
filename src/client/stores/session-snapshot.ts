import { INFO_ORIGIN } from '../../browser/site.js';
import { isSupportedLanguage } from '../../shared/i18n/languages.js';
import type { Guide } from '../../shared/schemas.js';
import { type Profile } from '../api/account.js';
import {
  ApiError,
  errorMessage,
  isConflictError,
  isUnauthorizedError,
  type ConditionalResult,
} from '../api/transport.js';
import type { CalendarStore } from './calendar-store.js';

import { AccountChanged, type ReadProfile } from './account-scope.js';
import type {
  AuthBootstrap,
  AuthMode,
  SessionApiDeps,
  SessionEnvironment,
} from './session-store.js';
export interface AuthenticatedSnapshot {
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

export function readEmailHash(hash: string): string | null {
  return new URLSearchParams(hash.slice(1)).get('email');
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

function resolvePreviewLanguage(url: URL): string | null {
  const raw = url.searchParams.get('lang');
  return raw && isSupportedLanguage(raw) ? raw : null;
}

interface SnapshotInput {
  calendar: CalendarStore;
  expectedUserId: string | null;
  readProfile: ReadProfile;
  guideTag: string | null;
  isInitialBoot: boolean;
  api: SessionApiDeps;
  env: SessionEnvironment;
  signal: AbortSignal;
}

async function loadAuthenticatedSnapshot(params: SnapshotInput): Promise<AuthenticatedSnapshot> {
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

// A landing link selects a method, never a provider URL or an account.
// Strip it even for authenticated visitors so signing out cannot replay it.
function takeSignupMethod(env: SessionEnvironment) {
  const url = env.getUrl();
  if (
    url.pathname !== '/' ||
    !url.hash.startsWith('#signup=') ||
    url.searchParams.has('oauth') ||
    readEmailHash(url.hash) !== null
  ) {
    return;
  }
  const method = url.hash.slice('#signup='.length);
  env.replaceUrl(`${url.pathname}${url.search}`);
  if (method === 'email') {
    return method;
  }
  if (
    typeof document !== 'undefined' &&
    document.referrer === `${INFO_ORIGIN}/` &&
    (method === 'whatsapp' || method === 'telegram' || method === 'discord')
  ) {
    return method;
  }
  if (method === 'whatsapp') {
    return 'confirmWhatsApp';
  }
}

function selectSignupMethod(
  bootstrap: AuthBootstrap,
  method: NonNullable<ReturnType<typeof takeSignupMethod>>,
) {
  if (method === 'email') {
    bootstrap.mode = 'register';
  } else if (method === 'confirmWhatsApp') {
    if (bootstrap.whatsappAvailable) {
      bootstrap.confirmWhatsApp = true;
    } else {
      bootstrap.inspectError = 'WhatsApp is not configured.';
    }
  } else if (bootstrap[`${method}Available`]) {
    bootstrap.landingChannel = method;
  } else {
    bootstrap.inspectError = {
      whatsapp: 'WhatsApp is not configured.',
      telegram: 'Telegram is not configured.',
      discord: 'Discord is not configured.',
    }[method];
  }
}

export async function fetchSessionSnapshot(params: SnapshotInput): Promise<SessionLoadResult> {
  const originalHash = params.env.getHash();
  const method = takeSignupMethod(params.env);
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
      const bootstrap =
        emailBootstrap ?? (await loadSignedOutBootstrap('', params.api, params.signal));
      if (!emailBootstrap && !bootstrap.agreementId && method) {
        selectSignupMethod(bootstrap, method);
      }
      return { kind: 'signed_out', bootstrap };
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
