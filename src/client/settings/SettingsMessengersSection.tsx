import { PreferencePicker } from './PreferencePicker.js';
import { sessionStore } from '../stores/index.js';
import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  disconnectTelegram,
  getProfile,
  getTelegramLinkStatus,
  startTelegramLink,
  type Profile,
} from '../api/account.js';
import {
  parseTelegramUrl,
  reserveTelegramWindow,
  handoffTelegramWindow,
  closeTelegramWindow,
} from '../auth/auth-helpers.js';
import { pendingApproval } from '../api/approval.js';
import { linkCopy } from '../../shared/i18n/bot-links.js';
import { t, languages, getLanguage } from '../i18n/register.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsAccountSection.styles.js';

const LINK_INITIAL_POLL_DELAY = 1500;
const LINK_POLL_DELAY = 2500;

export interface SettingsMessengersSectionProps {
  profile: Profile | null;
  onProfileChange: (profile: Profile) => void;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
}

type Messenger = 'telegram' | 'whatsapp' | 'discord';
function isLinked(profile: Profile, channel: Messenger) {
  return channel === 'discord'
    ? Boolean(profile.discord?.linked)
    : channel === 'whatsapp'
      ? profile.whatsapp.linked
      : Boolean(profile.telegram);
}
interface MessengerPollerState {
  channel: Messenger;
  timer: ReturnType<typeof setTimeout> | undefined;
  controller: AbortController | null;
  accountId: string | undefined;
  challenge: string;
  expiresAt: number;
  active: boolean;
  setReviewInChat: (review: boolean) => void;
  onError: (error: unknown) => void;
}

async function pollMessengerStatus(
  state: MessengerPollerState,
  openLifetime: AbortLifetime,
  stop: () => void,
  scheduleNext: () => void,
) {
  const accountId = state.accountId;
  if (
    !accountId ||
    !state.active ||
    !openLifetime.isActive() ||
    document.visibilityState === 'hidden'
  ) {
    return;
  }
  if (Date.now() > state.expiresAt) {
    stop();
    state.onError(Error('This link request has expired.'));
    return;
  }
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  const signal = AbortSignal.any([openLifetime.getSignal(), controller.signal]);
  const isCurrent = () =>
    state.active &&
    !signal.aborted &&
    state.controller === controller &&
    state.accountId === accountId;
  try {
    const result = await getTelegramLinkStatus({
      channel: state.channel,
      challenge: state.challenge,
      signal,
    });
    if (!isCurrent()) {
      return;
    }
    if (result.reviewInChat) {
      state.setReviewInChat(true);
    }
    if (result.status === 'approved') {
      await sessionStore.runProfileOperation(accountId, signal, async (active) => {
        const updated = await getProfile({ signal: active });
        if (active.aborted || !isCurrent()) {
          return;
        }
        // Empty-account adoption moves the session to a different calendar.
        // Only a same-account link can keep the current guide and return route.
        if (updated.id !== accountId) {
          stop();
          location.reload();
          return;
        }
        if (!isLinked(updated, state.channel)) {
          throw Error('Could not process the request.');
        }
        stop();
        sessionStore.setProfile(updated);
      });
      return;
    }
    if (result.status !== 'pending') {
      stop();
      state.onError(
        Error(
          result.status === 'denied'
            ? state.channel === 'discord'
              ? 'Couldn’t complete Discord authorization. Please try again.'
              : state.channel === 'whatsapp'
                ? 'Linking was declined in WhatsApp.'
                : 'Linking was declined in Telegram.'
            : 'This link request has expired.',
        ),
      );
      return;
    }
  } catch (error) {
    if (isCurrent() && !isAbortError(error)) {
      stop();
      state.onError(error);
    }
    return;
  }
  if (isCurrent()) {
    scheduleNext();
  }
}

function useMessengerLinkPoller(
  channel: Messenger,
  accountId: string | undefined,
  open: boolean,
  openLifetime: AbortLifetime,
  onError: (error: unknown) => void,
) {
  const [reviewInChat, setReviewInChat] = useState(false);
  const [botUrl, setBotUrl] = useState<string | null>(null);
  const prevAccountIdRef = useRef(accountId);
  const refs = useRef<MessengerPollerState>({
    channel,
    timer: undefined,
    controller: null,
    accountId,
    challenge: '',
    expiresAt: 0,
    active: false,
    setReviewInChat,
    onError,
  });
  refs.current.accountId = accountId;
  refs.current.onError = onError;

  const clearActivePoll = useCallback(() => {
    const state = refs.current;
    state.active = false;
    setReviewInChat(false);
    state.challenge = '';
    state.expiresAt = 0;
    clearTimeout(state.timer);
    state.timer = undefined;
    state.controller?.abort();
    state.controller = null;
  }, []);

  const stop = useCallback(() => {
    clearActivePoll();
    setBotUrl(null);
  }, [clearActivePoll]);

  const poll = useCallback(() => {
    const scheduleNext = () => {
      refs.current.timer = setTimeout(() => {
        poll();
      }, LINK_POLL_DELAY);
    };
    void pollMessengerStatus(refs.current, openLifetime, stop, scheduleNext);
  }, [openLifetime, stop]);

  useLayoutEffect(() => {
    const accountChanged = prevAccountIdRef.current !== accountId;
    prevAccountIdRef.current = accountId;
    if (!open || accountChanged) {
      stop();
    }
  }, [open, accountId, stop]);

  useEffect(() => {
    const onVisibility = () => {
      clearTimeout(refs.current.timer);
      if (
        document.visibilityState === 'visible' &&
        refs.current.active &&
        refs.current.challenge &&
        openLifetime.isActive()
      ) {
        poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearActivePoll();
    };
  }, [clearActivePoll, openLifetime, poll]);

  const start = useCallback(
    (url: string, challenge: string, expiresAt: number) => {
      if (!openLifetime.isActive()) {
        return;
      }
      clearActivePoll();
      setBotUrl(url);
      refs.current.challenge = challenge;
      refs.current.expiresAt = expiresAt;
      refs.current.active = true;
      refs.current.timer = setTimeout(poll, LINK_INITIAL_POLL_DELAY);
    },
    [clearActivePoll, openLifetime, poll],
  );

  return { botUrl, start, hint: reviewInChat ? linkCopy(getLanguage()).review : '' };
}

async function requestMessengerLink(
  channel: Messenger,
  expectedAccount: string,
  signal: AbortSignal,
) {
  // Reserve a tab during the click, before a slow request loses user activation.
  // If reauthentication needs this tab, dismiss the blank window immediately.
  let popup = reserveTelegramWindow();
  let interrupted = false;
  const unsubscribe = pendingApproval.subscribe((prompt) => {
    if (prompt && popup) {
      closeTelegramWindow(popup);
      popup = null;
      interrupted = true;
    }
  });
  try {
    const result = await startTelegramLink({ channel, expectedAccount, signal });
    signal.throwIfAborted();
    const url = parseTelegramUrl(result.botUrl, channel);
    handoffTelegramWindow(interrupted ? reserveTelegramWindow() : popup, url);
    popup = null;
    return { ...result, url };
  } finally {
    unsubscribe();
    closeTelegramWindow(popup);
  }
}

function useMessengerLinkAction({
  channel,
  profile,
  open,
  openLifetime,
  startPolling,
  onProfileChange,
  onError,
}: {
  channel: Messenger;
  profile: Profile | null;
  open: boolean;
  openLifetime: AbortLifetime;
  startPolling: (url: string, challenge: string, expiresAt: number) => void;
  onProfileChange: (profile: Profile) => void;
  onError: (error: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const linkControllerRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      linkControllerRef.current?.abort();
      linkControllerRef.current = null;
      setBusy(false);
    }
    return () => {
      linkControllerRef.current?.abort();
      linkControllerRef.current = null;
    };
  }, [open]);

  const trigger = async () => {
    if (linkControllerRef.current || !openLifetime.isActive() || !profile) {
      return;
    }
    const controller = new AbortController();
    linkControllerRef.current = controller;
    setBusy(true);
    const signal = AbortSignal.any([openLifetime.getSignal(), controller.signal]);
    try {
      if (isLinked(profile, channel)) {
        await sessionStore.runProfileOperation(profile.id, signal, async (signal) => {
          const updated = await disconnectTelegram({
            channel,
            expectedAccount: profile.id,
            signal,
          });
          if (!signal.aborted) {
            onProfileChange(updated);
          }
        });
        return;
      }
      const result = await requestMessengerLink(channel, profile.id, signal);
      if (!signal.aborted) {
        startPolling(result.url.href, result.challenge, result.expiresAt);
      }
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        onError(error);
      }
    } finally {
      if (linkControllerRef.current === controller) {
        linkControllerRef.current = null;
        if (!signal.aborted) {
          setBusy(false);
        }
      }
    }
  };

  return { busy, trigger };
}

function chatUrl(profile: Profile | null, channel: Messenger) {
  if (channel === 'telegram' && profile?.telegramBotUsername) {
    return `https://t.me/${profile.telegramBotUsername}`;
  }
  if (channel === 'whatsapp' && profile?.whatsappBotPhone && profile.whatsapp.implemented) {
    return `https://wa.me/${profile.whatsappBotPhone}`;
  }
  if (channel === 'discord' && profile?.discord?.implemented && profile.discord.botId) {
    return `https://discord.com/users/${profile.discord.botId}`;
  }
  return undefined;
}

function OpenBot({ channel, url }: { channel: Messenger; url: string }) {
  return (
    <a
      id={`${channel}-open-bot`}
      class={styles.openBot}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t(
        channel === 'discord'
          ? 'Open Daymerit in Discord'
          : channel === 'telegram'
            ? 'Open Telegram'
            : 'Open WhatsApp',
      )}
    >
      <span>{t('Open')}</span>
      <svg
        width="15"
        height="15"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 12 12 4M5 4h7v7" />
      </svg>
    </a>
  );
}

const pendingStatus = {
  telegram: 'Confirm in Telegram',
  discord: 'Confirm in Discord',
  whatsapp: 'Confirm in WhatsApp',
} as const;

function MessengerRow({
  channel,
  connected,
  emailVerified,
  busy,
  botUrl,
  hint,
  directUrl,
  onToggle,
}: {
  channel: Messenger;
  connected: boolean;
  emailVerified: boolean;
  busy: boolean;
  botUrl: string | null;
  hint: string;
  directUrl: string | undefined;
  onToggle: () => void;
}) {
  const pendingUrl = hint && channel === 'discord' && directUrl ? directUrl : botUrl;
  const status = connected ? 'Connected' : pendingUrl ? pendingStatus[channel] : 'Not connected';
  return (
    <div class={styles.accountRow} role="group" aria-labelledby={`messenger-${channel}-name`}>
      <div class={styles.linkedAccount}>
        <div class={styles.linkedAccountInfo}>
          <span id={`messenger-${channel}-name`} class={styles.linkedAccountName}>
            {channel === 'discord' ? 'Discord' : channel === 'telegram' ? 'Telegram' : 'WhatsApp'}
          </span>
          <small
            id={`${channel}-account-state`}
            aria-live="polite"
            class={cx(styles.linkedAccountState, connected && styles.linkedAccountConnected)}
          >
            {t(status)}
          </small>
        </div>
        {connected && directUrl && !botUrl && <OpenBot channel={channel} url={directUrl} />}
        <button
          type="button"
          id={`link-${channel}`}
          class={styles.linkedAccountButton}
          aria-busy={busy || undefined}
          data-pending={pendingUrl && !connected ? 'true' : undefined}
          disabled={busy || (connected && !emailVerified)}
          title={
            connected && !emailVerified
              ? t(
                  channel === 'discord'
                    ? 'Verify an email before disconnecting Discord.'
                    : channel === 'whatsapp'
                      ? 'Verify an email before disconnecting WhatsApp.'
                      : 'Verify an email before disconnecting Telegram.',
                )
              : undefined
          }
          aria-describedby={`${channel}-account-state`}
          onClick={() => {
            if (pendingUrl && !connected) {
              window.open(pendingUrl, '_blank', 'noopener,noreferrer');
              return;
            }
            onToggle();
          }}
        >
          <span>{t(connected ? 'Disconnect linked account' : 'Connect')}</span>
        </button>
      </div>
      {connected && channel === 'discord' && directUrl && (
        <p class={styles.accountEmptyValue}>
          {t(
            'Open the chat, type / and select /start from the command list. Repeat after 15 minutes of inactivity.',
          )}
        </p>
      )}
      {hint && (
        <p role="status" class={styles.accountEmptyValue}>
          {hint}
        </p>
      )}
    </div>
  );
}

function UpcomingMessengerRow({ id, name }: { id: string; name: string }) {
  return (
    <div class={styles.accountRow} role="group" aria-labelledby={`messenger-${id}-name`}>
      <div class={styles.linkedAccount}>
        <div class={styles.linkedAccountInfo}>
          <span id={`messenger-${id}-name`} class={styles.linkedAccountName}>
            {name}
          </span>
          <small class={styles.linkedAccountState}>{t('Coming soon')}</small>
        </div>
        <button type="button" id={`link-${id}`} class={styles.linkedAccountButton} disabled>
          {t('Connect')}
        </button>
      </div>
    </div>
  );
}

function MessengerConnection({
  channel,
  profile,
  onProfileChange,
  onError,
  onClearError,
}: SettingsMessengersSectionProps & { channel: Messenger }) {
  const openLifetime = useAbortLifetime(true);
  const messengerLink = useMessengerLinkPoller(channel, profile?.id, true, openLifetime, onError);
  const { busy: messengerBusy, trigger: handleMessengerLink } = useMessengerLinkAction({
    channel,
    profile,
    open: true,
    openLifetime,
    startPolling: messengerLink.start,
    onProfileChange,
    onError,
  });

  return (
    <MessengerRow
      channel={channel}
      connected={Boolean(profile && isLinked(profile, channel))}
      emailVerified={Boolean(profile?.emailVerified)}
      busy={messengerBusy}
      hint={messengerLink.hint}
      botUrl={messengerLink.botUrl}
      directUrl={chatUrl(profile, channel)}
      onToggle={() => {
        onClearError?.();
        void handleMessengerLink();
      }}
    />
  );
}

function VoiceLanguage({
  profile,
  onError,
  onClearError,
}: SettingsMessengersSectionProps & { profile: Profile }) {
  const lifetime = useAbortLifetime(true);
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    const signal = lifetime.getSignal();
    setBusy(true);
    onClearError?.();
    try {
      await sessionStore.saveProfile({
        expectedAccount: profile.id,
        voiceLanguage: value || null,
        signal,
      });
    } catch (error) {
      if (!signal.aborted) {
        onError(error);
      }
    } finally {
      if (!signal.aborted) {
        setBusy(false);
      }
    }
  };
  return (
    <div class={styles.accountRow}>
      <PreferencePicker
        id="voice-language"
        label={t('Voice message language')}
        value={profile.voice_language ?? ''}
        disabled={busy}
        options={[
          ['', t('Detect automatically')],
          ...Object.entries(languages).map(([code, [name]]) => [code, name] as const),
        ]}
        onSelect={(value) => void save(value)}
      />
      {profile.voice_language && (
        <small class={styles.accountEmptyValue}>
          {t(
            'Choose the language you speak in voice messages. Replies use your Daymerit language.',
          )}
        </small>
      )}
    </div>
  );
}

export function SettingsMessengersSection(props: SettingsMessengersSectionProps) {
  const { profile } = props;
  return (
    <section id="messengers-settings" hidden={!profile}>
      <div class={styles.accountCard}>
        <MessengerConnection {...props} channel="telegram" />
        <MessengerConnection {...props} channel="whatsapp" />
        {profile?.discord?.implemented || profile?.discord?.linked ? (
          <MessengerConnection {...props} channel="discord" />
        ) : (
          <UpcomingMessengerRow id="discord" name="Discord" />
        )}
        {profile && <VoiceLanguage {...props} profile={profile} />}
      </div>
    </section>
  );
}
