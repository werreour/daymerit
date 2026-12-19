import { Icon } from '../ui/IconLibrary.js';
import { CancelButton, DangerConfirmButton } from '../ui/Confirmation.styles.js';
import {
  AddEmailForm,
  EmailDisclosure,
  emptyEmail,
  SettingsEmailLink,
} from './EmailDisclosure.styles.js';
import {
  RemoveConfirmText,
  RemoveEmailActions,
  RemoveEmailButton,
  RemoveEmailConfirm,
  RemoveEmailNote,
} from './EmailRemoval.styles.js';
import type { ComponentChildren } from 'preact';
import { sessionStore } from '../stores/index.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  attachAccountEmail,
  removeAccountEmail,
  requestEmailChange,
  type Profile,
} from '../api/account.js';
import { resendEmailAuth } from '../api/auth.js';
import { getLanguage, t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import {
  AccountEmailValue,
  AccountFieldLabel,
  accountRow,
  AccountRowHeader,
  AccountStatusBanner,
  EmailActionPrimary,
  EmailActions,
  VerifiedMark,
} from './SettingsAccountSection.styles.js';

export interface SettingsAccountSectionProps {
  profile: Profile | null;
  open: boolean;
  onProfileChange: (profile: Profile) => void;
  onError: (error: unknown) => void;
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
  const canRemoveEmail = Boolean(
    profile?.email &&
    (profile.telegram ||
      (profile.discord?.implemented && profile.discord.linked) ||
      (profile.whatsapp.implemented && profile.whatsapp.linked)),
  );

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
      await sessionStore.runProfileOperation(accountId, signal, async (signal) => {
        const updated = await removeAccountEmail({ expectedAccount: accountId, signal });
        if (!signal.aborted) {
          setConfirmingRemove(false);
          onStatus(null);
          onEmailSubmitted();
          onProfileChange(updated);
        }
      });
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
  disabled,
  onOpen,
  onInput,
  onSubmit,
}: {
  detailsRef: { current: HTMLDetailsElement | null };
  input: string;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onInput: (value: string) => void;
  onSubmit: (event: SubmitEvent) => void;
}) {
  return (
    <SettingsEmailLink
      ref={detailsRef}
      id="change-email-settings"
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          return;
        }
        if (disabled) {
          event.currentTarget.open = false;
          return;
        }
        onOpen();
      }}
    >
      <summary
        aria-disabled={disabled ? 'true' : undefined}
        onClick={(event) => {
          if (disabled) {
            event.preventDefault();
          }
        }}
      >
        <span>{t('Change email')}</span>
        <Icon name="down" />
      </summary>
      <AddEmailForm id="change-email-form" onSubmit={onSubmit}>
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
      </AddEmailForm>
    </SettingsEmailLink>
  );
}

function RemoveEmailConfirmBox({
  discord,
  whatsapp,
  busy,
  confirmButtonRef,
  cancelButtonRef,
  onCancel,
  onConfirm,
}: {
  discord: boolean;
  whatsapp: boolean;
  busy: boolean;
  confirmButtonRef: { current: HTMLButtonElement | null };
  cancelButtonRef: { current: HTMLButtonElement | null };
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <RemoveEmailConfirm id="remove-email-confirm-box">
      <RemoveConfirmText>
        {t(
          discord
            ? 'You can still sign in with Discord.'
            : whatsapp
              ? 'You can still sign in with WhatsApp.'
              : 'You can still sign in with Telegram.',
        )}
      </RemoveConfirmText>
      <RemoveEmailActions>
        <DangerConfirmButton
          ref={confirmButtonRef}
          id="confirm-remove-email"
          type="button"
          disabled={busy}
          onClick={onConfirm}
        >
          {t(busy ? 'Removing…' : 'Remove email')}
        </DangerConfirmButton>
        <CancelButton
          ref={cancelButtonRef}
          id="cancel-remove-email"
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          {t('Cancel')}
        </CancelButton>
      </RemoveEmailActions>
    </RemoveEmailConfirm>
  );
}

function MailIcon() {
  return (
    <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="m4 7 8 6 8-6" />
    </svg>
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
    <EmailDisclosure ref={detailsRef} id="email-link-settings" hidden={hidden}>
      <summary>
        <MailIcon />
        <span>{t('Add email')}</span>
        <Icon name="down" />
      </summary>
      <AddEmailForm id="add-email-form" hidden={hidden} onSubmit={onSubmit}>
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
      </AddEmailForm>
    </EmailDisclosure>
  );
}

function useRemoveEmailControls({
  open,
  hasEmail,
  confirmingRemove,
  canRemoveEmail,
  changingEmail,
  removingEmail,
  setConfirmingRemove,
  emailDetailsRef,
  changeEmailDetailsRef,
}: {
  open: boolean;
  hasEmail: boolean;
  confirmingRemove: boolean;
  canRemoveEmail: boolean;
  changingEmail: boolean;
  removingEmail: boolean;
  setConfirmingRemove: (value: boolean) => void;
  emailDetailsRef: { current: HTMLDetailsElement | null };
  changeEmailDetailsRef: { current: HTMLDetailsElement | null };
}) {
  const removeButtonRef = useRef<HTMLButtonElement>(null);
  const confirmRemoveButtonRef = useRef<HTMLButtonElement>(null);
  const cancelRemoveButtonRef = useRef<HTMLButtonElement>(null);
  const focusIntentRef = useRef<'open' | 'cancel' | null>(null);
  const wasRemovingRef = useRef(false);

  useLayoutEffect(() => {
    const wasRemoving = wasRemovingRef.current;
    wasRemovingRef.current = removingEmail;
    if (!open) {
      focusIntentRef.current = null;
      return;
    }
    if (wasRemoving && !removingEmail) {
      if (!hasEmail) {
        emailDetailsRef.current?.querySelector('summary')?.focus();
      } else if (confirmingRemove) {
        confirmRemoveButtonRef.current?.focus();
      }
      return;
    }
    if (focusIntentRef.current === 'open' && confirmingRemove && canRemoveEmail) {
      focusIntentRef.current = null;
      cancelRemoveButtonRef.current?.focus();
      return;
    }
    if (focusIntentRef.current === 'cancel' && !confirmingRemove) {
      focusIntentRef.current = null;
      removeButtonRef.current?.focus();
    }
  }, [open, hasEmail, confirmingRemove, canRemoveEmail, removingEmail, emailDetailsRef]);

  const handleOpenChangeEmail = () => {
    if (!removingEmail) {
      focusIntentRef.current = null;
      setConfirmingRemove(false);
    }
  };
  const handleRequestRemove = () => {
    if (changingEmail) {
      return;
    }
    if (changeEmailDetailsRef.current) {
      changeEmailDetailsRef.current.open = false;
    }
    focusIntentRef.current = 'open';
    setConfirmingRemove(true);
  };
  const handleCancelRemove = () => {
    focusIntentRef.current = 'cancel';
    setConfirmingRemove(false);
  };

  return {
    removeButtonRef,
    confirmRemoveButtonRef,
    cancelRemoveButtonRef,
    handleOpenChangeEmail,
    handleRequestRemove,
    handleCancelRemove,
  };
}

function EmailActionsRow({
  hasEmail,
  isVerified,
  email,
  emailDetailsRef,
  changeEmailDetailsRef,
  removeButtonRef,
  onOpenChangeEmail,
  onRequestRemove,
}: {
  hasEmail: boolean;
  isVerified: boolean;
  email: ReturnType<typeof useEmailAccountActions>;
  emailDetailsRef: { current: HTMLDetailsElement | null };
  changeEmailDetailsRef: { current: HTMLDetailsElement | null };
  removeButtonRef: { current: HTMLButtonElement | null };
  onOpenChangeEmail: () => void;
  onRequestRemove: () => void;
}) {
  return (
    <EmailActions>
      <EmailActionPrimary
        id="verify-account-email"
        type="button"
        hidden={!hasEmail || isVerified}
        disabled={email.verifying}
        onClick={() => void email.resendVerification()}
      >
        {t('Verify your email')}
      </EmailActionPrimary>
      {isVerified && (
        <ChangeEmailDisclosure
          detailsRef={changeEmailDetailsRef}
          input={email.changeEmailInput}
          busy={email.changingEmail}
          disabled={email.removingEmail}
          onOpen={onOpenChangeEmail}
          onInput={email.setChangeEmailInput}
          onSubmit={(event) => void email.submitChangeEmail(event)}
        />
      )}
      {hasEmail && !email.confirmingRemove && (
        <RemoveEmailButton
          ref={removeButtonRef}
          id="remove-account-email"
          type="button"
          disabled={email.removingEmail || email.changingEmail || !email.canRemoveEmail}
          title={
            !email.canRemoveEmail ? t('Connect a messenger before removing your email.') : undefined
          }
          onClick={onRequestRemove}
        >
          {t('Remove email')}
        </RemoveEmailButton>
      )}
      <AddEmailDisclosure
        detailsRef={emailDetailsRef}
        hidden={hasEmail}
        input={email.emailInput}
        busy={email.addingEmail}
        onInput={email.setEmailInput}
        onSubmit={(event) => void email.submitAddEmail(event)}
      />
    </EmailActions>
  );
}

function EmailAccountLayout({
  profile,
  children,
}: {
  profile: Profile | null;
  children: ComponentChildren;
}) {
  const email = profile?.email;
  const header = (
    <AccountRowHeader hidden={!email}>
      <AccountFieldLabel id="account-email-label">{t('Email')}</AccountFieldLabel>
      <AccountEmailValue id="account-email-value">
        {email ?? ''}
        {profile?.emailVerified && <VerifiedMark>{' ✓'}</VerifiedMark>}
      </AccountEmailValue>
    </AccountRowHeader>
  );
  if (email && profile.emailVerified) {
    return (
      <EmailDisclosure>
        <summary id="linked-email-toggle">
          <MailIcon />
          {header}
          <Icon name="down" />
        </summary>
        <div class={accountRow}>{children}</div>
      </EmailDisclosure>
    );
  }
  return (
    <div class={email ? accountRow : emptyEmail} role="group" aria-label={t('Email')}>
      {header}
      {children}
    </div>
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
  const removeControls = useRemoveEmailControls({
    open,
    hasEmail,
    confirmingRemove: email.confirmingRemove,
    canRemoveEmail: email.canRemoveEmail,
    changingEmail: email.changingEmail,
    removingEmail: email.removingEmail,
    setConfirmingRemove: email.setConfirmingRemove,
    emailDetailsRef,
    changeEmailDetailsRef,
  });

  return (
    <EmailAccountLayout profile={profile}>
      <AccountStatusBanner id="account-email-status" role="status" hidden={!email.emailStatus}>
        {email.emailStatus ? t(email.emailStatus) : ''}
      </AccountStatusBanner>
      <EmailActionsRow
        hasEmail={hasEmail}
        isVerified={isVerified}
        email={email}
        emailDetailsRef={emailDetailsRef}
        changeEmailDetailsRef={changeEmailDetailsRef}
        removeButtonRef={removeControls.removeButtonRef}
        onOpenChangeEmail={removeControls.handleOpenChangeEmail}
        onRequestRemove={removeControls.handleRequestRemove}
      />
      {hasEmail && !email.canRemoveEmail && (
        <RemoveEmailNote id="remove-email-guard-note">
          {t('Connect a messenger before removing your email.')}
        </RemoveEmailNote>
      )}
      {hasEmail && email.confirmingRemove && email.canRemoveEmail && (
        <RemoveEmailConfirmBox
          discord={Boolean(
            !profile?.telegram && profile?.discord?.implemented && profile.discord.linked,
          )}
          whatsapp={!profile?.telegram}
          busy={email.removingEmail}
          confirmButtonRef={removeControls.confirmRemoveButtonRef}
          cancelButtonRef={removeControls.cancelRemoveButtonRef}
          onCancel={removeControls.handleCancelRemove}
          onConfirm={() => void email.confirmRemoveEmail()}
        />
      )}
    </EmailAccountLayout>
  );
}

export function SettingsAccountSection({
  profile,
  open,
  onProfileChange,
  onError,
}: SettingsAccountSectionProps) {
  const openLifetime = useAbortLifetime(open);

  return (
    <section id="account-settings" hidden={!profile}>
      <EmailAccountBlock
        profile={profile}
        open={open}
        openLifetime={openLifetime}
        onProfileChange={onProfileChange}
        onError={onError}
      />
    </section>
  );
}
