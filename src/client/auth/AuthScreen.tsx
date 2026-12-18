import { revealApp } from '../boot.js';
import { isConflictError } from '../api/transport.js';
import { submitTelegramAgreement } from '../api/auth.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import { cx } from '@linaria/core';
import { useState, useCallback, useLayoutEffect, useRef } from 'preact/hooks';
import { ThemeToggle } from '../theme/ThemeControls.js';
import { SOURCE_URL } from '../../shared/config.js';
import { getLanguage, languages, LocalizedText, t } from '../i18n/register.js';
import { sessionStore, type AuthMode } from '../stores/index.js';
import { brandMark, icon, iconButton, legalLinks, wordmark } from '../ui/controls.styles.js';
import { headingCopyKey, passwordLabelCopyKey, submitCopyKey } from './auth-helpers.js';
import * as styles from './AuthScreen.styles.js';
import {
  useEmailAuth,
  usePasswordStrength,
  type FeedbackTone,
  type StrengthHint,
} from './useEmailAuth.js';
import { useTelegramLogin } from './useTelegramLogin.js';

function AuthHeader({
  language,
  onOpenSettings,
}: {
  language: string;
  onOpenSettings: () => void;
}) {
  const activeName = languages[language]?.[0] ?? '';
  return (
    <div class={styles.authHeader}>
      <a class={cx(wordmark, styles.authBrand)} href="/">
        <img
          class={brandMark}
          src="/favicon.svg"
          width={23}
          height={23}
          alt=""
          aria-hidden="true"
        />
        Daymerit
      </a>
      <div class={styles.authHeaderActions}>
        <a
          id="auth-source-link"
          class={iconButton}
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('Source code')}
          title={t('Source code')}
        >
          <svg class={icon} aria-hidden="true">
            <use href="#icon-github" />
          </svg>
        </a>
        <ThemeToggle location="auth" />
        <button
          type="button"
          class={styles.loginLanguage}
          id="login-language"
          aria-label={t('Language: {language}', { language: activeName })}
          aria-haspopup="dialog"
          onClick={onOpenSettings}
        >
          <svg class={cx(icon, styles.languageGlobe)} viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" />
          </svg>
          <span id="login-language-value">{activeName}</span>
          <svg class={cx(icon, styles.languageChevron)} aria-hidden="true">
            <use href="#icon-down" />
          </svg>
        </button>
      </div>
    </div>
  );
}

interface EmailFormProps {
  showForm: boolean;
  mode: AuthMode;
  purpose: string;
  registering: boolean;
  needsPassword: boolean;
  passwordLabel: string;
  emailHidden: boolean;
  choosing: boolean;
  email: string;
  password: string;
  agreementChecked: boolean;
  submitting: boolean;
  strengthHint: StrengthHint;
  agreementRef: { current: HTMLInputElement | null };
  onEmailInput: (value: string) => void;
  onPasswordInput: (value: string) => void;
  onAgreementChange: (checked: boolean) => void;
  onSubmit: (event: SubmitEvent) => void;
}

function RegistrationAgreement(
  props: Pick<EmailFormProps, 'agreementRef' | 'agreementChecked' | 'onAgreementChange'> & {
    telegram?: boolean;
  },
) {
  return (
    <label
      id={props.telegram ? 'telegram-agreement-row' : 'registration-agreement-row'}
      class={styles.registrationAgreement}
    >
      <input
        ref={props.agreementRef}
        id={props.telegram ? 'telegram-agreement' : 'registration-agreement'}
        type="checkbox"
        required
        checked={props.agreementChecked}
        onChange={(event) => props.onAgreementChange(event.currentTarget.checked)}
      />
      <span>
        <LocalizedText
          message="I agree to the {terms} and have read the {privacy}."
          slots={{
            terms: (
              <a href="/terms" target="_blank" rel="noopener noreferrer">
                {t('Terms of use')}
              </a>
            ),
            privacy: (
              <a href="/privacy" target="_blank" rel="noopener noreferrer">
                {t('Privacy notice')}
              </a>
            ),
          }}
        />
      </span>
    </label>
  );
}

function EmailAuthForm(props: EmailFormProps) {
  return (
    <form
      id="email-auth-form"
      class={styles.authForm}
      hidden={!props.showForm}
      onSubmit={props.onSubmit}
    >
      <label htmlFor="auth-email" hidden={props.emailHidden}>
        {t('Email')}
      </label>
      <input
        id="auth-email"
        type="email"
        autoComplete="username"
        name="email"
        required={!props.emailHidden}
        disabled={props.emailHidden}
        hidden={props.emailHidden}
        maxLength={254}
        inputMode="email"
        value={props.email}
        onInput={(event) => props.onEmailInput(event.currentTarget.value)}
      />
      <label id="auth-password-label" htmlFor="auth-password" hidden={!props.needsPassword}>
        {props.passwordLabel}
      </label>
      <input
        id="auth-password"
        type="password"
        autoComplete={props.choosing ? 'new-password' : 'current-password'}
        name="password"
        required={props.needsPassword}
        disabled={!props.needsPassword}
        hidden={!props.needsPassword}
        aria-describedby={props.choosing ? 'password-help' : undefined}
        value={props.password}
        onInput={(event) => props.onPasswordInput(event.currentTarget.value)}
      />
      <p
        id="password-help"
        class={cx(styles.authHelp, styles.passwordHelp)}
        role="status"
        hidden={!props.choosing}
        data-strength={
          props.strengthHint.score !== null ? String(props.strengthHint.score) : undefined
        }
      >
        {props.strengthHint.text}
      </p>
      {props.registering && (
        <RegistrationAgreement
          agreementRef={props.agreementRef}
          agreementChecked={props.agreementChecked}
          onAgreementChange={props.onAgreementChange}
        />
      )}
      <button id="email-auth-submit" type="submit" disabled={props.submitting}>
        {t(submitCopyKey(props.mode, props.purpose))}
      </button>
    </form>
  );
}

function AuthActions({
  signedOut,
  mode,
  resending,
  onForgot,
  onResend,
  onToggleMode,
}: {
  signedOut: boolean;
  mode: AuthMode;
  resending: boolean;
  onForgot: () => void;
  onResend: () => void;
  onToggleMode: () => void;
}) {
  return (
    <div class={styles.authActions}>
      <button
        id="auth-forgot"
        type="button"
        class={styles.authTextButton}
        hidden={!signedOut || mode !== 'login'}
        onClick={onForgot}
      >
        {t('Forgot password?')}
      </button>
      <button
        id="auth-resend"
        type="button"
        class={styles.authTextButton}
        hidden={!signedOut || mode !== 'waiting'}
        disabled={resending}
        onClick={onResend}
      >
        {t('Resend email')}
      </button>
      <button
        id="auth-mode"
        type="button"
        class={styles.authTextButton}
        hidden={!signedOut}
        onClick={onToggleMode}
      >
        {t(mode === 'login' ? 'Create an account' : 'Back to sign in')}
      </button>
    </div>
  );
}

const messengers = [
  { channel: 'telegram', brand: 'Telegram', label: 'Continue with Telegram' },
  { channel: 'whatsapp', brand: 'WhatsApp', label: 'Continue with WhatsApp' },
  { channel: 'discord', brand: 'Discord', label: 'Continue with Discord' },
] as const;

interface AuthMessengerProps {
  telegramAvailable: boolean;
  discordAvailable: boolean;
  onMessengerStart: (channel: (typeof messengers)[number]['channel'], focused: boolean) => void;
  whatsappAvailable: boolean;

  telegramStarting: boolean;
  waitingBotUrl: string | null;
  displayedFeedback: string;
  feedbackTone: FeedbackTone;
  showRetryButton: boolean;
  telegramLinkRef: { current: HTMLAnchorElement | null };
  onRetry: () => void;
}
function AuthMessengersAndFeedback(props: AuthMessengerProps) {
  const showFeedback = Boolean(props.displayedFeedback) || props.showRetryButton;
  const available = messengers.filter(({ channel }) => props[`${channel}Available`]);
  return (
    <>
      <div class={styles.authDivider} id="auth-divider" hidden={!available.length}>
        <span>{t('or')}</span>
      </div>
      <div class={styles.messengers} hidden={!available.length || Boolean(props.waitingBotUrl)}>
        {available.map(({ channel, brand, label }) => (
          <button
            key={channel}
            type="button"
            id={`${channel}-start`}
            class={styles.authSecondary}
            aria-label={t(label)}
            disabled={props.telegramStarting}
            onClick={(event) =>
              props.onMessengerStart(channel, document.activeElement === event.currentTarget)
            }
          >
            <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
              <use href={`#icon-${channel}`} />
            </svg>
            {available.length === 1 ? t(label) : brand}
          </button>
        ))}
      </div>
      <a
        ref={props.telegramLinkRef}
        id="telegram-login"
        class={cx(
          styles.authSecondary,
          styles.telegramLogin,
          Boolean(props.waitingBotUrl) && styles.telegramWaiting,
        )}
        href={props.waitingBotUrl ?? '#'}
        target="_blank"
        rel="noopener noreferrer"
        hidden={!props.waitingBotUrl}
      >
        {t(
          props.waitingBotUrl?.startsWith('https://discord.com/')
            ? 'Open Discord'
            : props.waitingBotUrl?.startsWith('https://wa.me/')
              ? 'Open WhatsApp'
              : props.waitingBotUrl
                ? 'Open Telegram'
                : 'Continue with Telegram',
        )}
      </a>
      <div class={styles.authFeedback} hidden={!showFeedback}>
        <p
          id="connection-message"
          role={props.feedbackTone === 'error' ? 'alert' : 'status'}
          data-tone={props.feedbackTone}
        >
          {props.displayedFeedback}
        </p>
        <button
          type="button"
          id="retry-connection"
          class={styles.retryButton}
          hidden={!props.showRetryButton}
          onClick={props.onRetry}
        >
          {t('Try again')}
        </button>
      </div>
      <nav class={cx(legalLinks, styles.authLegal, 'auth-legal')} aria-label="Daymerit">
        <a href="/landing">{t('About Daymerit')}</a>
        <a href="/terms">{t('Terms of use')}</a>
        <a href="/privacy">{t('Privacy')}</a>
      </nav>
    </>
  );
}

function useAuthCardController() {
  const phase = sessionStore.phase.value;
  const language = getLanguage();
  const authSessionKey = sessionStore.authSessionKey.value;
  const authBootstrap = sessionStore.authBootstrap.value;
  const connectionError = sessionStore.connectionError.value;
  const signedOut = phase === 'signed_out';
  const agreementRef = useRef<HTMLInputElement>(null);
  const telegramLinkRef = useRef<HTMLAnchorElement>(null);

  const onApproved = useCallback(() => {
    void sessionStore.refresh();
  }, []);

  const form = useEmailAuth(
    signedOut,
    authSessionKey,
    authBootstrap,
    onApproved,
    sessionStore.clearEmailBootstrapToken,
  );
  const { setFeedback } = form;
  const onTelegramFeedback = useCallback(
    (key: string, tone: FeedbackTone) => {
      setFeedback({ key, tone });
    },
    [setFeedback],
  );

  const telegramAllowed = signedOut && form.mode !== 'complete';
  const telegram = useTelegramLogin({
    active: telegramAllowed,
    sessionKey: authSessionKey,
    onApproved(channel) {
      if (channel === 'discord') {
        sessionStore.finishDiscordSignIn();
      }
      onApproved();
    },
    onFeedback: onTelegramFeedback,
  });

  useLayoutEffect(() => {
    if (telegram.waitingChannel === 'discord') {
      return sessionStore.deferRefreshForDiscord();
    }
  }, [telegram.waitingChannel]);

  useLayoutEffect(() => {
    if (telegramAllowed && telegram.waitingBotUrl && telegram.restoreFocus) {
      telegramLinkRef.current?.focus({ preventScroll: true });
    }
  }, [telegramAllowed, telegram.waitingBotUrl, telegram.restoreFocus]);

  const choosing =
    signedOut && form.mode === 'complete' && form.requiresPassword && form.settingPassword;
  const strengthHint = usePasswordStrength(
    choosing,
    form.password,
    form.email,
    form.pendingEmail,
    language,
  );
  const displayedFeedback =
    phase === 'loading' || phase === 'error'
      ? t(connectionError)
      : form.feedback
        ? t(form.feedback.key)
        : '';
  const feedbackTone: FeedbackTone =
    phase === 'error'
      ? 'error'
      : phase === 'loading'
        ? 'neutral'
        : (form.feedback?.tone ?? 'neutral');

  return {
    phase,
    language,
    authBootstrap,
    signedOut,
    telegramAllowed,
    form,
    telegram,
    choosing,
    strengthHint,
    displayedFeedback,
    feedbackTone,
    agreementRef,
    telegramLinkRef,
  };
}

function AuthCardContent() {
  const {
    phase,
    language,
    authBootstrap,
    signedOut,
    telegramAllowed,
    form,
    telegram,
    choosing,
    strengthHint,
    displayedFeedback,
    feedbackTone,
    agreementRef,
    telegramLinkRef,
  } = useAuthCardController();

  return (
    <div class={styles.authCard}>
      <AuthHeader language={language} onOpenSettings={() => sessionStore.setSettingsOpen(true)} />
      <h1 id="auth-heading">{t(headingCopyKey(form.mode, form.purpose))}</h1>
      {signedOut &&
        form.mode === 'complete' &&
        form.purpose === 'change_email' &&
        form.targetEmail && (
          <p id="auth-target-email" class={styles.authTargetEmail}>
            <LocalizedText
              message="New email: {email}"
              slots={{ email: <strong>{form.targetEmail}</strong> }}
            />
          </p>
        )}
      <EmailAuthForm
        showForm={signedOut && form.mode !== 'waiting'}
        mode={form.mode}
        purpose={form.purpose}
        registering={form.registering}
        needsPassword={form.mode === 'login' || (form.mode === 'complete' && form.requiresPassword)}
        passwordLabel={t(passwordLabelCopyKey(form.mode, form.purpose, form.settingPassword))}
        emailHidden={form.mode === 'complete'}
        choosing={choosing}
        email={form.email}
        password={form.password}
        agreementChecked={form.agreementChecked}
        submitting={form.submitting}
        strengthHint={strengthHint}
        agreementRef={agreementRef}
        onEmailInput={form.setEmail}
        onPasswordInput={(value) => {
          form.setPassword(value);
          if (choosing) {
            form.setFeedback(null);
          }
        }}
        onAgreementChange={form.setAgreementChecked}
        onSubmit={(event) => void form.handleSubmit(event)}
      />
      <AuthActions
        signedOut={signedOut}
        mode={form.mode}
        resending={form.resending}
        onForgot={() => form.switchMode('forgot')}
        onResend={() => void form.handleResend()}
        onToggleMode={() => form.switchMode(form.mode === 'login' ? 'register' : 'login')}
      />
      <AuthMessengersAndFeedback
        telegramAvailable={telegramAllowed && Boolean(authBootstrap?.telegramAvailable)}
        whatsappAvailable={telegramAllowed && Boolean(authBootstrap?.whatsappAvailable)}
        discordAvailable={telegramAllowed && Boolean(authBootstrap?.discordAvailable)}
        onMessengerStart={(channel, focused) => void telegram.startSignIn(focused, channel)}
        telegramStarting={telegram.starting}
        waitingBotUrl={telegramAllowed ? telegram.waitingBotUrl : null}
        displayedFeedback={displayedFeedback}
        feedbackTone={feedbackTone}
        showRetryButton={phase === 'error'}
        telegramLinkRef={telegramLinkRef}
        onRetry={() => void sessionStore.refresh()}
      />
    </div>
  );
}

function TelegramAgreement({ agreementId }: { agreementId: string }) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const checkbox = useRef<HTMLInputElement>(null);
  const lifetime = useAbortLifetime();
  useLayoutEffect(() => {
    void revealApp().then(() => {
      if (document.activeElement === document.body) {
        checkbox.current?.focus();
      }
    });
  }, []);
  const finish = async (accept: boolean) => {
    if (busy || (accept && !checked)) {
      return;
    }
    setBusy(true);
    setError('');
    const signal = lifetime.getSignal();
    try {
      await submitTelegramAgreement(agreementId, accept, signal);
      if (!signal.aborted) {
        await sessionStore.refresh();
      }
    } catch (reason) {
      if (signal.aborted) {
        return;
      }
      if (isConflictError(reason)) {
        sessionStore.expireAgreement(agreementId);
      } else {
        setError('Could not prepare sign-in. Please try again.');
        if (document.activeElement === document.body) {
          checkbox.current?.focus();
        }
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class={styles.authCard}>
      <AuthHeader
        language={getLanguage()}
        onOpenSettings={() => sessionStore.setSettingsOpen(true)}
      />
      <h1 id="auth-heading">{t('Create your account')}</h1>
      <form
        class={styles.authForm}
        onSubmit={(event) => {
          event.preventDefault();
          void finish(true);
        }}
      >
        <RegistrationAgreement
          telegram
          agreementChecked={checked}
          agreementRef={checkbox}
          onAgreementChange={setChecked}
        />
        <button type="submit" disabled={!checked || busy}>
          {t('Create an account')}
        </button>
      </form>
      <div class={styles.authActions}>
        <button
          type="button"
          class={styles.authTextButton}
          disabled={busy}
          onClick={() => void finish(false)}
        >
          {t('Cancel')}
        </button>
      </div>
      {error && (
        <div class={styles.authFeedback}>
          <p role="alert" data-tone="error">
            {t(error)}
          </p>
        </div>
      )}
    </div>
  );
}

export function AuthScreen() {
  const agreementId = sessionStore.authBootstrap.value?.agreementId;
  const previousAgreement = useRef(agreementId);
  useLayoutEffect(() => {
    if (previousAgreement.current && !agreementId) {
      document.getElementById('telegram-start')?.focus();
    }
    previousAgreement.current = agreementId;
  }, [agreementId]);
  const phase = sessionStore.phase.value;
  return (
    <section
      id="connection-state"
      class={styles.connectionState}
      aria-live="polite"
      hidden={phase === 'authenticated'}
    >
      {phase === 'signed_out' && agreementId ? (
        <TelegramAgreement key={agreementId} agreementId={agreementId} />
      ) : (
        <AuthCardContent />
      )}
    </section>
  );
}
