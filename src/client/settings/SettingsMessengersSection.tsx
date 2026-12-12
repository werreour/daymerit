import { sessionStore } from '../stores/index.js';
import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  disconnectTelegram,
  getTelegramLinkStatus,
  startTelegramLink,
  type Profile,
} from '../api/account.js';
import { parseTelegramUrl } from '../auth/auth-helpers.js';
import { t } from '../i18n/register.js';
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

interface TelegramPollerState {
  timer: ReturnType<typeof setTimeout> | undefined;
  controller: AbortController | null;
  accountId: string | undefined;
  challenge: string;
  expiresAt: number;
  active: boolean;
  onError: (error: unknown) => void;
}

async function pollTelegramStatus(
  state: TelegramPollerState,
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
      challenge: state.challenge,
      signal,
    });
    if (!isCurrent()) {
      return;
    }
    if (result.status === 'approved') {
      stop();
      location.reload();
      return;
    }
    if (result.status !== 'pending') {
      stop();
      state.onError(
        Error(
          result.status === 'denied'
            ? 'Linking was declined in Telegram.'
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

function useTelegramLinkPoller(
  accountId: string | undefined,
  open: boolean,
  openLifetime: AbortLifetime,
  onError: (error: unknown) => void,
) {
  const [botUrl, setBotUrl] = useState<string | null>(null);
  const wasOpenRef = useRef(false);
  const prevAccountIdRef = useRef(accountId);
  const refs = useRef<TelegramPollerState>({
    timer: undefined,
    controller: null,
    accountId,
    challenge: '',
    expiresAt: 0,
    active: false,
    onError,
  });
  refs.current.accountId = accountId;
  refs.current.onError = onError;

  const clearActivePoll = useCallback(() => {
    const state = refs.current;
    state.active = false;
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
    void pollTelegramStatus(refs.current, openLifetime, stop, scheduleNext);
  }, [openLifetime, stop]);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    const accountChanged = prevAccountIdRef.current !== accountId;
    wasOpenRef.current = open;
    prevAccountIdRef.current = accountId;
    if (!open || accountChanged) {
      stop();
    } else if (!wasOpen) {
      setBotUrl(null);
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

  return { botUrl, start };
}

function useTelegramLinkAction({
  profile,
  open,
  openLifetime,
  startPolling,
  onProfileChange,
  onError,
}: {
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
      if (profile.telegram) {
        await sessionStore.runProfileOperation(profile.id, signal, async (signal) => {
          const updated = await disconnectTelegram({ expectedAccount: profile.id, signal });
          if (!signal.aborted) {
            onProfileChange(updated);
          }
        });
        return;
      }
      const result = await startTelegramLink({ expectedAccount: profile.id, signal });
      if (!signal.aborted) {
        const validUrl = parseTelegramUrl(result.botUrl);
        startPolling(validUrl.href, result.challenge, result.expiresAt);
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

const UPCOMING_MESSENGERS = [
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'discord', name: 'Discord' },
] as const;

function TelegramMessengerRow({
  connected,
  emailVerified,
  busy,
  botUrl,
  onToggle,
}: {
  connected: boolean;
  emailVerified: boolean;
  busy: boolean;
  botUrl: string | null;
  onToggle: () => void;
}) {
  return (
    <div class={styles.accountRow} role="group" aria-labelledby="messenger-telegram-name">
      <div class={styles.linkedAccount}>
        <div class={styles.linkedAccountInfo}>
          <span id="messenger-telegram-name" class={styles.linkedAccountName}>
            Telegram
          </span>
          <small
            id="telegram-account-state"
            class={cx(styles.linkedAccountState, connected && styles.linkedAccountConnected)}
          >
            {t(connected ? 'Connected' : 'Not connected')}
          </small>
        </div>
        <button
          type="button"
          id="link-telegram"
          class={styles.linkedAccountButton}
          disabled={busy || (connected && !emailVerified)}
          title={
            connected && !emailVerified
              ? t('Verify an email before disconnecting Telegram.')
              : undefined
          }
          onClick={onToggle}
        >
          {t(connected ? 'Disconnect linked account' : 'Connect')}
        </button>
      </div>
      <a
        id="telegram-link-open"
        class={styles.telegramPendingLink}
        {...(botUrl ? { href: botUrl } : {})}
        target="_blank"
        rel="noopener noreferrer"
        hidden={!botUrl}
      >
        {t('Open Telegram')}
      </a>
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

export function SettingsMessengersSection({
  profile,
  onProfileChange,
  onError,
  onClearError,
}: SettingsMessengersSectionProps) {
  const openLifetime = useAbortLifetime(true);
  const telegramLink = useTelegramLinkPoller(profile?.id, true, openLifetime, onError);
  const { busy: telegramBusy, trigger: handleTelegramLink } = useTelegramLinkAction({
    profile,
    open: true,
    openLifetime,
    startPolling: telegramLink.start,
    onProfileChange,
    onError,
  });

  return (
    <section id="messengers-settings" hidden={!profile}>
      <div class={styles.accountCard}>
        <TelegramMessengerRow
          connected={Boolean(profile?.telegram)}
          emailVerified={Boolean(profile?.emailVerified)}
          busy={telegramBusy}
          botUrl={telegramLink.botUrl}
          onToggle={() => {
            onClearError?.();
            void handleTelegramLink();
          }}
        />
        {UPCOMING_MESSENGERS.map((messenger) => (
          <UpcomingMessengerRow key={messenger.id} id={messenger.id} name={messenger.name} />
        ))}
      </div>
    </section>
  );
}
