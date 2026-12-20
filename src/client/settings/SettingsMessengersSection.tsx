import {
  LinkedAccount,
  LinkedAccountButton,
  linkedAccountConnected,
  LinkedAccountInfo,
  LinkedAccountName,
  LinkedAccountState,
  OpenBotLink,
} from './SettingsMessengersSection.styles.js';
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
import { AccountCard, accountEmptyValue, accountRow } from './SettingsAccountSection.styles.js';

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
    <OpenBotLink
      id={`${channel}-open-bot`}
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
    </OpenBotLink>
  );
}

const messengerLabel = {
  telegram: {
    name: 'Telegram',
    pending: 'Confirm in Telegram',
    verify: 'Verify an email before disconnecting Telegram.',
  },
  discord: {
    name: 'Discord',
    pending: 'Confirm in Discord',
    verify: 'Verify an email before disconnecting Discord.',
  },
  whatsapp: {
    name: 'WhatsApp',
    pending: 'Confirm in WhatsApp',
    verify: 'Verify an email before disconnecting WhatsApp.',
  },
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
  const label = messengerLabel[channel];
  const pendingUrl = connected
    ? null
    : hint && channel === 'discord' && directUrl
      ? directUrl
      : botUrl;
  const needsVerification = connected && !emailVerified;
  const status = connected ? 'Connected' : pendingUrl ? label.pending : 'Not connected';
  return (
    <div class={accountRow} role="group" aria-labelledby={`messenger-${channel}-name`}>
      <LinkedAccount>
        <LinkedAccountInfo>
          <LinkedAccountName id={`messenger-${channel}-name`}>{label.name}</LinkedAccountName>
          <LinkedAccountState
            id={`${channel}-account-state`}
            aria-live="polite"
            class={cx(connected && linkedAccountConnected)}
          >
            {t(status)}
          </LinkedAccountState>
        </LinkedAccountInfo>
        {connected && directUrl && !botUrl && <OpenBot channel={channel} url={directUrl} />}
        <LinkedAccountButton
          type="button"
          id={`link-${channel}`}
          aria-busy={busy || undefined}
          data-pending={pendingUrl ? 'true' : undefined}
          disabled={busy || needsVerification}
          title={needsVerification ? t(label.verify) : undefined}
          aria-describedby={`${channel}-account-state`}
          onClick={() => {
            if (pendingUrl) {
              window.open(pendingUrl, '_blank', 'noopener,noreferrer');
              return;
            }
            onToggle();
          }}
        >
          <span>{t(connected ? 'Disconnect linked account' : 'Connect')}</span>
        </LinkedAccountButton>
      </LinkedAccount>
      {connected && channel === 'discord' && directUrl && (
        <p class={accountEmptyValue}>
          {t(
            'Open the chat, type / and select /start from the command list. Repeat after 15 minutes of inactivity.',
          )}
        </p>
      )}
      {hint && (
        <p role="status" class={accountEmptyValue}>
          {hint}
        </p>
      )}
    </div>
  );
}

function UnconfiguredDiscordRow() {
  return (
    <div class={accountRow} role="group" aria-labelledby="messenger-discord-name">
      <LinkedAccount>
        <LinkedAccountInfo>
          <LinkedAccountName id="messenger-discord-name">Discord</LinkedAccountName>
          <LinkedAccountState>{t('Discord is not configured.')}</LinkedAccountState>
        </LinkedAccountInfo>
        <LinkedAccountButton type="button" id="link-discord" disabled>
          {t('Connect')}
        </LinkedAccountButton>
      </LinkedAccount>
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
    <div class={accountRow}>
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
      <small class={accountEmptyValue}>
        {profile.voice_language
          ? t(
              'Choose the language you speak in voice messages. Replies use your Daymerit language.',
            )
          : t(
              'We detect the language you speak. We also try your Daymerit language and prefer it if both transcripts make sense.',
            )}
      </small>
    </div>
  );
}

export function SettingsMessengersSection(props: SettingsMessengersSectionProps) {
  const { profile } = props;
  return (
    <section id="messengers-settings" hidden={!profile}>
      <AccountCard>
        <MessengerConnection {...props} channel="telegram" />
        <MessengerConnection {...props} channel="whatsapp" />
        {profile?.discord?.implemented || profile?.discord?.linked ? (
          <MessengerConnection {...props} channel="discord" />
        ) : (
          <UnconfiguredDiscordRow />
        )}
        {profile && <VoiceLanguage {...props} profile={profile} />}
      </AccountCard>
    </section>
  );
}
