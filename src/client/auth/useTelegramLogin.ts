import { clearWhatsAppReturn, openWhatsAppHere } from './whatsapp-return.js';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pollTelegramAuthStatus, requestTelegramAuth, recordAuthStep } from '../api/auth.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import {
  browserContextPayload,
  closeTelegramWindow,
  handoffTelegramWindow,
  parseTelegramUrl,
  reserveTelegramWindow,
} from './auth-helpers.js';

const INITIAL_POLL_DELAY = 1500;
const POLL_DELAY = 2500;
const MAX_POLL_DELAY = 15000;
const DEFAULT_PENDING_MS = 10 * 60_000;

type LoginChannel = 'telegram' | 'whatsapp' | 'discord';

export interface UseTelegramLoginArgs {
  active: boolean;
  sessionKey: number;
  onApproved: (channel: LoginChannel) => void;
  onFeedback: (key: string, tone: 'neutral' | 'error') => void;
}

interface PollerState {
  channel: LoginChannel;
  timer: ReturnType<typeof setTimeout> | undefined;
  controller: AbortController | null;
  enabled: boolean;
  active: boolean;
  starting: boolean;
  manualHandoff: boolean;
  polling: boolean;
  expiresAt: number;
  delay: number;
  generation: number;
  onApproved: (channel: LoginChannel) => void;
  onFeedback: (key: string, tone: 'neutral' | 'error') => void;
}

function resolveExpiresAt(expiresAt: number | null | undefined): number {
  if (typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > 0) {
    return expiresAt;
  }
  return Date.now() + DEFAULT_PENDING_MS;
}

function handleTerminalStatus(status: string, state: PollerState, stop: () => void): boolean {
  if (status === 'approved' || status === 'agreement') {
    stop();
    state.onApproved(state.channel);
    return true;
  }
  if (status === 'denied') {
    stop();
    state.onFeedback(
      state.channel === 'discord'
        ? 'Couldn’t complete Discord authorization. Please try again.'
        : state.channel === 'whatsapp'
          ? 'Sign-in was declined in WhatsApp.'
          : 'Sign-in was declined in Telegram.',
      'error',
    );
    return true;
  }
  if (status === 'expired') {
    stop();
    state.onFeedback('This sign-in request has expired.', 'error');
    return true;
  }
  return false;
}

async function runPollIteration(state: PollerState, stop: () => void, scheduleNext: () => void) {
  if (!state.active || state.polling) {
    return;
  }
  clearTimeout(state.timer);
  state.timer = undefined;
  if (Date.now() >= state.expiresAt) {
    stop();
    state.onFeedback('This sign-in request has expired.', 'error');
    return;
  }
  if (document.visibilityState === 'hidden') {
    return;
  }
  const generation = state.generation;
  const controller = new AbortController();
  state.controller = controller;
  state.polling = true;
  try {
    const result = await pollTelegramAuthStatus({ signal: controller.signal });
    if (!state.active || generation !== state.generation) {
      return;
    }
    state.delay = POLL_DELAY;
    if (handleTerminalStatus(result.status, state, stop)) {
      return;
    }
  } catch (error) {
    if (!state.active || generation !== state.generation || isAbortError(error)) {
      return;
    }
    state.delay = Math.min(state.delay * 2, MAX_POLL_DELAY);
    state.onFeedback('Waiting for approval. Reconnecting…', 'neutral');
  } finally {
    if (generation === state.generation) {
      state.polling = false;
      if (state.controller === controller) {
        state.controller = null;
      }
    }
  }

  if (state.active && generation === state.generation) {
    scheduleNext();
  }
}

function openMessenger(
  state: PollerState,
  generation: number,
  popup: Window | null,
  botUrl: URL,
  fromLanding: boolean,
) {
  const opened = handoffTelegramWindow(popup, botUrl);
  if (!opened && fromLanding && state.channel === 'whatsapp') {
    closeTelegramWindow(popup);
    openWhatsAppHere(
      botUrl,
      state.expiresAt,
      () => state.active && !state.manualHandoff && generation === state.generation,
    );
  }
}

async function performTelegramStart(
  state: PollerState,
  channel: LoginChannel,
  hadFocus: boolean,
  poll: () => void,
  setStarting: (value: boolean) => void,
  setWaitingBotUrl: (url: string | null) => void,
  setRestoreFocus: (value: boolean) => void,
  fromLanding: boolean,
) {
  if (!state.enabled || state.active || state.starting) {
    return;
  }
  const generation = state.generation;
  const controller = new AbortController();
  const telegramWindow = reserveTelegramWindow();
  state.controller = controller;
  state.starting = true;
  state.manualHandoff = false;
  setStarting(true);
  state.channel = channel;
  state.onFeedback(
    channel === 'discord'
      ? 'Confirm in Discord'
      : channel === 'whatsapp'
        ? 'Send the prefilled message in WhatsApp to sign in.'
        : 'Approve sign-in in Telegram',
    'neutral',
  );

  try {
    const result = await requestTelegramAuth({
      channel,
      payload: browserContextPayload(),
      signal: controller.signal,
    });
    if (generation !== state.generation) {
      closeTelegramWindow(telegramWindow);
      return;
    }
    if (result.status === 'approved') {
      closeTelegramWindow(telegramWindow);
      state.timer = setTimeout(() => {
        if (generation === state.generation) {
          state.onApproved(state.channel);
        }
      }, 0);
      return;
    }
    const botUrl = parseTelegramUrl(result.botUrl, channel);
    const expiresAt = resolveExpiresAt(result.expiresAt);
    setRestoreFocus(hadFocus);
    setWaitingBotUrl(botUrl.href);
    state.onFeedback(
      channel === 'discord'
        ? 'Confirm in Discord'
        : channel === 'whatsapp'
          ? 'Send the prefilled message in WhatsApp to sign in.'
          : 'Open the bot and approve this browser. Your calendar will open here automatically.',
      'neutral',
    );
    state.expiresAt = expiresAt;
    state.delay = POLL_DELAY;
    state.active = true;
    const initialWait = Math.min(INITIAL_POLL_DELAY, Math.max(1, expiresAt - Date.now()));
    state.timer = setTimeout(poll, initialWait);
    openMessenger(state, generation, telegramWindow, botUrl, fromLanding);
  } catch (error) {
    closeTelegramWindow(telegramWindow);
    if (generation === state.generation && !isAbortError(error)) {
      if (channel === 'whatsapp') {
        recordAuthStep('whatsappError');
      }
      state.onFeedback('Could not prepare sign-in. Please try again.', 'error');
    }
  } finally {
    if (generation === state.generation) {
      state.starting = false;
      if (state.controller === controller) {
        state.controller = null;
      }
      setStarting(false);
    }
  }
}

function usePollingVisibility(refs: { current: PollerState }, poll: () => void, stop: () => void) {
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(refs.current.timer);
        refs.current.timer = undefined;
      } else if (refs.current.active) {
        poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [poll, refs, stop]);
}

function useResumeWhatsApp(
  refs: { current: PollerState },
  setResuming: (value: boolean) => void,
  poll: () => void,
) {
  return useCallback(
    (deadline: number) => {
      const state = refs.current;
      if (!state.enabled || state.active || state.starting) {
        return;
      }
      state.channel = 'whatsapp';
      state.expiresAt = Math.min(deadline, Date.now() + DEFAULT_PENDING_MS);
      state.active = true;
      setResuming(true);
      state.onFeedback('Waiting for WhatsApp confirmation…', 'neutral');
      poll();
    },
    [refs, setResuming, poll],
  );
}

function usePollerState(
  active: boolean,
  onApproved: UseTelegramLoginArgs['onApproved'],
  onFeedback: UseTelegramLoginArgs['onFeedback'],
) {
  const refs = useRef<PollerState>({
    channel: 'telegram',
    timer: undefined,
    controller: null,
    enabled: active,
    active: false,
    starting: false,
    manualHandoff: false,
    polling: false,
    expiresAt: 0,
    delay: POLL_DELAY,
    generation: 0,
    onApproved,
    onFeedback,
  });
  refs.current.enabled = active;
  refs.current.onApproved = onApproved;
  refs.current.onFeedback = onFeedback;

  return refs;
}

export function useTelegramLogin({
  active,
  sessionKey,
  onApproved,
  onFeedback,
}: UseTelegramLoginArgs) {
  const [resuming, setResuming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [waitingBotUrl, setWaitingBotUrl] = useState<string | null>(null);
  const [restoreFocus, setRestoreFocus] = useState(false);

  const refs = usePollerState(active, onApproved, onFeedback);

  const stop = useCallback(() => {
    const state = refs.current;
    if (state.active && state.channel === 'whatsapp') {
      clearWhatsAppReturn();
    }
    state.active = false;
    setResuming(false);
    state.starting = false;
    state.polling = false;
    state.generation += 1;
    clearTimeout(state.timer);
    state.timer = undefined;
    state.controller?.abort();
    state.controller = null;
    setStarting(false);
    setWaitingBotUrl(null);
    setRestoreFocus(false);
  }, [refs]);

  const poll = useCallback(() => {
    const state = refs.current;
    const scheduleNext = () => {
      const wait = Math.min(state.delay, Math.max(1, state.expiresAt - Date.now()));
      state.timer = setTimeout(() => {
        void runPollIteration(state, stop, scheduleNext);
      }, wait);
    };
    void runPollIteration(state, stop, scheduleNext);
  }, [refs, stop]);

  useLayoutEffect(() => {
    stop();
  }, [active, sessionKey, stop]);

  usePollingVisibility(refs, poll, stop);

  const startSignIn = useCallback(
    (hadFocus: boolean, channel: LoginChannel = 'telegram', fromLanding = false) =>
      performTelegramStart(
        refs.current,
        channel,
        hadFocus,
        poll,
        setStarting,
        setWaitingBotUrl,
        setRestoreFocus,
        fromLanding,
      ),
    [refs, poll],
  );

  const resumeWhatsApp = useResumeWhatsApp(refs, setResuming, poll);

  const activeChannel = resuming || starting || waitingBotUrl ? refs.current.channel : null;
  const cancel = useCallback(() => {
    stop();
    refs.current.onFeedback('', 'neutral');
  }, [refs, stop]);
  return {
    starting,
    resuming,
    activeChannel,
    waitingBotUrl,
    restoreFocus,
    startSignIn,
    resumeWhatsApp,
    markManualHandoff: () => {
      refs.current.manualHandoff = true;
    },
    cancel,
  };
}
