import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  attachAccountEmail,
  disconnectTelegram,
  getTelegramLinkStatus,
  removeAccountEmail,
  requestEmailChange,
  startTelegramLink,
  type Profile,
} from '../api/account.js';
import { resendEmailAuth } from '../api/auth.js';
import { parseTelegramUrl } from '../auth/auth-helpers.js';
import { getLanguage, t } from '../i18n/register.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsAccountSection.styles.js';
import { settingsNote, settingsSection } from './SettingsDialog.styles.js';

const LINK_INITIAL_POLL_DELAY = 1500;
const LINK_POLL_DELAY = 2500;

export interface SettingsAccountSectionProps {
  profile: Profile | null;
  open: boolean;
  onProfileChange: (profile: Profile) => void;
  onError: (error: unknown) => void;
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

async function runScopedTask(
  openLifetime: AbortLifetime,
  setBusy: (busy: boolean) => void,
  onError: (error: unknown) => void,
  task: (signal: AbortSignal) => Promise<void>,
) {
  const signal = openLifetime.getSignal();
  if (signal.aborted) {
    return;
  }
  setBusy(true);
  try {
    await task(signal);
  } catch (error) {
    if (!signal.aborted && !isAbortError(error)) {
      onError(error);
    }
  } finally {
    if (!signal.aborted) {
      setBusy(false);
    }
  }
}

function useEmailChangeAndRemove(
  profile: Profile | null,
  open: boolean,
  openLifetime: AbortLifetime,
  onProfileChange: (profile: Profile) => void,
  onError: (error: unknown) => void,
  onStatus: (status: string | null) => void,
  onEmailSubmitted: () => void,
) {
  const [changeEmailInput, setChangeEmailInput] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [removingEmail, setRemovingEmail] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const wasOpenRef = useRef(false);
  const canRemoveEmail = Boolean(profile?.email && profile.telegram);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      setChangeEmailInput('');
      setChangingEmail(false);
      setRemovingEmail(false);
      setConfirmingRemove(false);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!canRemoveEmail) {
      setConfirmingRemove(false);
    }
  }, [canRemoveEmail]);

  const submitChangeEmail = async (event: SubmitEvent) => {
    event.preventDefault();
    if (changingEmail || !profile) {
      return;
    }
    const accountId = profile.id;
    await runScopedTask(openLifetime, setChangingEmail, onError, async (signal) => {
      await requestEmailChange({
        email: changeEmailInput,
        language: getLanguage(),
        expectedAccount: accountId,
        signal,
      });
      if (!signal.aborted) {
        setChangeEmailInput('');
        onStatus('Check your new inbox');
        onEmailSubmitted();
      }
    });
  };

  const confirmRemoveEmail = async () => {
    if (removingEmail || !profile || !canRemoveEmail) {
      return;
    }
    const accountId = profile.id;
    await runScopedTask(openLifetime, setRemovingEmail, onError, async (signal) => {
      const updated = await removeAccountEmail({ expectedAccount: accountId, signal });
      if (!signal.aborted) {
        setConfirmingRemove(false);
        onStatus(null);
        onEmailSubmitted();
        onProfileChange(updated);
      }
    });
  };

  return {
    changeEmailInput,
    setChangeEmailInput,
    changingEmail,
    removingEmail,
    confirmingRemove,
    setConfirmingRemove,
    canRemoveEmail,
    submitChangeEmail,
    confirmRemoveEmail,
  };
}

function useEmailAccountActions(
  profile: Profile | null,
  open: boolean,
  openLifetime: AbortLifetime,
  onProfileChange: (profile: Profile) => void,
  onError: (error: unknown) => void,
  onEmailSubmitted: () => void,
) {
  const [emailInput, setEmailInput] = useState('');
  const [emailStatus, setEmailStatus] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [addingEmail, setAddingEmail] = useState(false);
  const wasOpenRef = useRef(false);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      setEmailInput('');
      setEmailStatus(null);
      setVerifying(false);
      setAddingEmail(false);
      onEmailSubmitted();
    }
  }, [open, onEmailSubmitted]);

  const lifecycle = useEmailChangeAndRemove(
    profile,
    open,
    openLifetime,
    onProfileChange,
    onError,
    setEmailStatus,
    onEmailSubmitted,
  );

  const resendVerification = async () => {
    if (!profile?.email || verifying) {
      return;
    }
    const email = profile.email;
    await runScopedTask(openLifetime, setVerifying, onError, async (signal) => {
      await resendEmailAuth({ endpoint: 'resend', email, language: getLanguage(), signal });
      if (!signal.aborted) {
        setEmailStatus('Check your email');
      }
    });
  };

  const submitAddEmail = async (event: SubmitEvent) => {
    event.preventDefault();
    if (addingEmail || !profile) {
      return;
    }
    const accountId = profile.id;
    await runScopedTask(openLifetime, setAddingEmail, onError, async (signal) => {
      await attachAccountEmail({
        email: emailInput,
        language: getLanguage(),
        expectedAccount: accountId,
        signal,
      });
      if (!signal.aborted) {
        setEmailInput('');
        setEmailStatus('Check your email');
        onEmailSubmitted();
      }
    });
  };

  return {
    emailInput,
    setEmailInput,
    emailStatus,
    verifying,
    addingEmail,
    resendVerification,
    submitAddEmail,
    ...lifecycle,
  };
}

function ChangeEmailDisclosure({
  detailsRef,
  input,
  busy,
  onInput,
  onSubmit,
}: {
  detailsRef: { current: HTMLDetailsElement | null };
  input: string;
  busy: boolean;
  onInput: (value: string) => void;
  onSubmit: (event: SubmitEvent) => void;
}) {
  return (
    <details ref={detailsRef} id="change-email-settings" class={styles.settingsEmailLink}>
      <summary>{t('Change email')}</summary>
      <form id="change-email-form" class={styles.addEmailForm} onSubmit={onSubmit}>
        <label htmlFor="change-account-email">{t('New email')}</label>
        <input
          id="change-account-email"
          type="email"
          autoComplete="email"
          maxLength={254}
          required
          value={input}
          onInput={(event) => onInput(event.currentTarget.value)}
        />
        <button id="change-email-submit" type="submit" disabled={busy}>
          {t('Send verification email')}
        </button>
      </form>
    </details>
  );
}

function RemoveEmailBlock({
  canRemove,
  confirming,
  busy,
  onRequestRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  canRemove: boolean;
  confirming: boolean;
  busy: boolean;
  onRequestRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  if (confirming && canRemove) {
    return (
      <div id="remove-email-confirm-box" class={styles.removeEmailConfirm}>
        <p class={settingsNote}>{t('You can still sign in with Telegram.')}</p>
        <div class={styles.removeEmailActions}>
          <button
            id="confirm-remove-email"
            type="button"
            class={styles.dangerActionButton}
            disabled={busy}
            onClick={onConfirmRemove}
          >
            {t(busy ? 'Removing…' : 'Remove email')}
          </button>
          <button id="cancel-remove-email" type="button" disabled={busy} onClick={onCancelRemove}>
            {t('Cancel')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div class={styles.removeEmailRow}>
      <button
        id="remove-account-email"
        type="button"
        class={styles.removeEmailButton}
        disabled={busy || !canRemove}
        title={!canRemove ? t('Link Telegram before removing your email.') : undefined}
        onClick={onRequestRemove}
      >
        {t('Remove email')}
      </button>
      {!canRemove && (
        <p id="remove-email-guard-note" class={styles.removeEmailNote}>
          {t('Link Telegram before removing your email.')}
        </p>
      )}
    </div>
  );
}

function AddEmailDisclosure({
  detailsRef,
  hidden,
  input,
  busy,
  onInput,
  onSubmit,
}: {
  detailsRef: { current: HTMLDetailsElement | null };
  hidden: boolean;
  input: string;
  busy: boolean;
  onInput: (value: string) => void;
  onSubmit: (event: SubmitEvent) => void;
}) {
  return (
    <details
      ref={detailsRef}
      id="email-link-settings"
      class={styles.settingsEmailLink}
      hidden={hidden}
    >
      <summary>{t('Add email (optional)')}</summary>
      <form id="add-email-form" class={styles.addEmailForm} hidden={hidden} onSubmit={onSubmit}>
        <label htmlFor="account-email">{t('Email')}</label>
        <input
          id="account-email"
          type="email"
          autoComplete="username"
          maxLength={254}
          required
          value={input}
          onInput={(event) => onInput(event.currentTarget.value)}
        />
        <button type="submit" disabled={busy}>
          {t('Send verification email')}
        </button>
      </form>
    </details>
  );
}

function EmailAccountBlock({
  profile,
  open,
  openLifetime,
  onProfileChange,
  onError,
}: {
  profile: Profile | null;
  open: boolean;
  openLifetime: AbortLifetime;
  onProfileChange: (profile: Profile) => void;
  onError: (error: unknown) => void;
}) {
  const emailDetailsRef = useRef<HTMLDetailsElement>(null);
  const changeEmailDetailsRef = useRef<HTMLDetailsElement>(null);
  const collapseEmailForms = useCallback(() => {
    if (emailDetailsRef.current) {
      emailDetailsRef.current.open = false;
    }
    if (changeEmailDetailsRef.current) {
      changeEmailDetailsRef.current.open = false;
    }
  }, []);
  const email = useEmailAccountActions(
    profile,
    open,
    openLifetime,
    onProfileChange,
    onError,
    collapseEmailForms,
  );
  const hasEmail = Boolean(profile?.email);
  const isVerified = Boolean(profile?.email && profile.emailVerified);
  const emailDisplay = profile?.email
    ? `${profile.email}${profile.emailVerified ? ' ✓' : ''}`
    : t('No email linked');

  return (
    <>
      <h3>{t('Your account')}</h3>
      <p id="account-email-value" class={settingsNote} hidden={!hasEmail}>
        {emailDisplay}
      </p>
      <button
        id="verify-account-email"
        type="button"
        hidden={!hasEmail || Boolean(profile?.emailVerified)}
        disabled={email.verifying}
        onClick={() => void email.resendVerification()}
      >
        {t('Verify your email')}
      </button>
      <p id="account-email-status" class={settingsNote} role="status" hidden={!email.emailStatus}>
        {email.emailStatus ? t(email.emailStatus) : ''}
      </p>
      {isVerified && (
        <ChangeEmailDisclosure
          detailsRef={changeEmailDetailsRef}
          input={email.changeEmailInput}
          busy={email.changingEmail}
          onInput={email.setChangeEmailInput}
          onSubmit={(event) => void email.submitChangeEmail(event)}
        />
      )}
      {hasEmail && (
        <RemoveEmailBlock
          canRemove={email.canRemoveEmail}
          confirming={email.confirmingRemove}
          busy={email.removingEmail}
          onRequestRemove={() => email.setConfirmingRemove(true)}
          onCancelRemove={() => email.setConfirmingRemove(false)}
          onConfirmRemove={() => void email.confirmRemoveEmail()}
        />
      )}
      <AddEmailDisclosure
        detailsRef={emailDetailsRef}
        hidden={hasEmail}
        input={email.emailInput}
        busy={email.addingEmail}
        onInput={email.setEmailInput}
        onSubmit={(event) => void email.submitAddEmail(event)}
      />
    </>
  );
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
        const updated = await disconnectTelegram({ expectedAccount: profile.id, signal });
        if (!signal.aborted) {
          onProfileChange(updated);
        }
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

export function SettingsAccountSection({
  profile,
  open,
  onProfileChange,
  onError,
}: SettingsAccountSectionProps) {
  const openLifetime = useAbortLifetime(open);
  const telegramLink = useTelegramLinkPoller(profile?.id, open, openLifetime, onError);
  const { busy: telegramBusy, trigger: handleTelegramLink } = useTelegramLinkAction({
    profile,
    open,
    openLifetime,
    startPolling: telegramLink.start,
    onProfileChange,
    onError,
  });

  return (
    <section
      id="account-settings"
      class={cx(settingsSection, styles.accountSettingsSection)}
      hidden={!profile}
    >
      <EmailAccountBlock
        profile={profile}
        open={open}
        openLifetime={openLifetime}
        onProfileChange={onProfileChange}
        onError={onError}
      />
      <h3>{t('Linked accounts')}</h3>
      <div class={styles.linkedAccount}>
        <span>
          Telegram{' '}
          <small id="telegram-account-state">
            {t(profile?.telegram ? 'Connected' : 'Not connected')}
          </small>
        </span>
        <button
          type="button"
          id="link-telegram"
          disabled={telegramBusy || (Boolean(profile?.telegram) && !profile?.emailVerified)}
          title={
            profile?.telegram && !profile.emailVerified
              ? t('Verify an email before disconnecting Telegram.')
              : undefined
          }
          onClick={() => {
            void handleTelegramLink();
          }}
        >
          {t(profile?.telegram ? 'Disconnect linked account' : 'Connect')}
        </button>
      </div>
      <a
        id="telegram-link-open"
        class={styles.telegramPendingLink}
        {...(telegramLink.botUrl ? { href: telegramLink.botUrl } : {})}
        target="_blank"
        rel="noopener noreferrer"
        hidden={!telegramLink.botUrl}
      >
        {t('Open Telegram')}
      </a>
    </section>
  );
}
