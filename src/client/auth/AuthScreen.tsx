import { LegalLinks } from '../ui/LegalLinks.js';
import { infoLink } from '../info-link.js';
import { revealApp } from '../boot.js';
import { isConflictError } from '../api/transport.js';
import { recordAuthStep, submitTelegramAgreement } from '../api/auth.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import { cx } from '@linaria/core';
import { useState, useCallback, useLayoutEffect, useRef } from 'preact/hooks';
import { ThemeToggle } from '../theme/ThemeControls.js';
import { Brand, SourceLink } from '../ui/Brand.js';
import { getLanguage, languages, LocalizedText, t } from '../i18n/register.js';
import type { AuthBootstrap } from '../stores/session-store.js';
import { sessionStore, type AuthMode } from '../stores/index.js';
import { icon, RetryButton, wordmark } from '../ui/controls.styles.js';
import { headingCopyKey, passwordLabelCopyKey, submitCopyKey } from './auth-helpers.js';
import {
  AuthActionRow,
  AuthBrand,
  AuthCard,
  AuthDivider,
  AuthFeedback,
  AuthForm,
  AuthToolbar,
  AuthHeaderActions,
  AuthHelp,
  authLegal,
  authSecondary,
  AuthIntro,
  AuthTextButton,
  ConnectionState,
  LanguageChevron,
  LanguageGlobe,
  LoginLanguage,
  Messengers,
  passwordHelp,
  registrationAgreement,
  TelegramLogin,
  telegramWaiting,
  WhatsAppAction,
} from './AuthScreen.styles.js';
import {
  useEmailAuth,
  usePasswordStrength,
  type FeedbackTone,
  type StrengthHint,
} from './useEmailAuth.js';
import { useTelegramLogin, whatsAppInstructions } from './useTelegramLogin.js';

function AuthHeader({
  language,
  onOpenSettings,
}: {
  language: string;
  onOpenSettings: () => void;
}) {
  const activeName = languages[language]?.[0] ?? '';
  return (
    <AuthToolbar>
      <AuthBrand class={wordmark} href="/">
        <Brand />
      </AuthBrand>
      <AuthHeaderActions>
        <SourceLink id="auth-source-link" />
        <ThemeToggle location="auth" />
        <LoginLanguage
          type="button"
          id="login-language"
          aria-label={t('Language: {language}', { language: activeName })}
          aria-haspopup="dialog"
          onClick={onOpenSettings}
        >
          <LanguageGlobe class={icon} aria-hidden="true">
            <use href="#icon-globe" />
          </LanguageGlobe>
          <span id="login-language-value">{activeName}</span>
          <LanguageChevron class={icon} aria-hidden="true">
            <use href="#icon-down" />
          </LanguageChevron>
        </LoginLanguage>
      </AuthHeaderActions>
    </AuthToolbar>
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
      class={registrationAgreement}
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
              <a href={infoLink('/terms')} target="_blank" rel="noopener noreferrer">
                {t('Terms of use')}
              </a>
            ),
            privacy: (
              <a href={infoLink('/privacy')} target="_blank" rel="noopener noreferrer">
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
    <AuthForm id="email-auth-form" hidden={!props.showForm} onSubmit={props.onSubmit}>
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
      <AuthHelp
        id="password-help"
        class={passwordHelp}
        role="status"
        hidden={!props.choosing}
        data-strength={
          props.strengthHint.score !== null ? String(props.strengthHint.score) : undefined
        }
      >
        {props.strengthHint.text}
      </AuthHelp>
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
    </AuthForm>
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
    <AuthActionRow>
      <AuthTextButton
        id="auth-forgot"
        type="button"
        hidden={!signedOut || mode !== 'login'}
        onClick={onForgot}
      >
        {t('Forgot password?')}
      </AuthTextButton>
      <AuthTextButton
        id="auth-resend"
        type="button"
        hidden={!signedOut || mode !== 'waiting'}
        disabled={resending}
        onClick={onResend}
      >
        {t('Resend email')}
      </AuthTextButton>
      <AuthTextButton id="auth-mode" type="button" hidden={!signedOut} onClick={onToggleMode}>
        {t(mode === 'login' ? 'Create an account' : 'Back to sign in')}
      </AuthTextButton>
    </AuthActionRow>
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
  onRetry: () => void;
}
function AuthMessengersAndFeedback(props: AuthMessengerProps) {
  const showFeedback = Boolean(props.displayedFeedback) || props.showRetryButton;
  const available = messengers.filter(({ channel }) => props[`${channel}Available`]);
  return (
    <>
      <AuthDivider id="auth-divider" hidden={!available.length}>
        <span>{t('or')}</span>
      </AuthDivider>
      <Messengers hidden={!available.length || Boolean(props.waitingBotUrl)}>
        {available.map(({ channel, brand, label }) => (
          <button
            key={channel}
            type="button"
            id={`${channel}-start`}
            class={authSecondary}
            aria-label={t(label)}
            disabled={props.telegramStarting}
            onClick={(event) => {
              if (channel === 'whatsapp') {
                recordAuthStep('whatsappClick');
              }
              props.onMessengerStart(channel, document.activeElement === event.currentTarget);
            }}
          >
            <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
              <use href={`#icon-${channel}`} />
            </svg>
            {available.length === 1 ? t(label) : brand}
          </button>
        ))}
      </Messengers>
      <TelegramLogin
        id="telegram-login"
        class={cx(
          authSecondary,
          props.waitingBotUrl &&
            !props.waitingBotUrl.startsWith('https://wa.me/') &&
            telegramWaiting,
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
      </TelegramLogin>
      <AuthFeedback hidden={!showFeedback}>
        <p
          id="connection-message"
          role={props.feedbackTone === 'error' ? 'alert' : 'status'}
          data-tone={props.feedbackTone}
        >
          {props.displayedFeedback}
        </p>
        <RetryButton
          type="button"
          id="retry-connection"
          hidden={!props.showRetryButton}
          onClick={props.onRetry}
        >
          {t('Try again')}
        </RetryButton>
      </AuthFeedback>
      <LegalLinks className={cx(authLegal, 'auth-legal')} />
    </>
  );
}

function useAuthProgress(signedOut: boolean, mode: AuthMode) {
  useLayoutEffect(() => {
    if (signedOut) {
      recordAuthStep('auth');
      if (mode === 'register') {
        recordAuthStep('registerForm');
      }
    }
  }, [signedOut, mode]);
}

function useLandingChannel(
  bootstrap: AuthBootstrap | null,
  sessionKey: number,
  { startSignIn, activeChannel }: ReturnType<typeof useTelegramLogin>,
) {
  const [dismissed, setDismissed] = useState<number>();
  const channel = dismissed === sessionKey ? undefined : bootstrap?.landingChannel;
  useLayoutEffect(() => {
    if (channel && channel !== 'whatsapp') {
      void startSignIn(true, channel);
    }
  }, [channel, startSignIn]);
  const handoff =
    channel === 'whatsapp' && bootstrap?.whatsappAvailable
      ? channel
      : activeChannel === channel
        ? activeChannel
        : null;
  return { handoff, dismissPrompt: () => setDismissed(sessionKey) };
}

function useAuthCardController() {
  const phase = sessionStore.phase.value;
  const language = getLanguage();
  const authSessionKey = sessionStore.authSessionKey.value;
  const authBootstrap = sessionStore.authBootstrap.value;
  const connectionError = sessionStore.connectionError.value;
  const signedOut = phase === 'signed_out';
  const agreementRef = useRef<HTMLInputElement>(null);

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
  useAuthProgress(signedOut, form.mode);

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
    onFeedback(key, tone) {
      form.setFeedback({ key, tone });
    },
  });

  const landing = useLandingChannel(
    telegramAllowed ? authBootstrap : null,
    authSessionKey,
    telegram,
  );

  useLayoutEffect(() => {
    if (telegram.waitingBotUrl && telegram.activeChannel === 'discord') {
      return sessionStore.deferRefreshForDiscord();
    }
  }, [telegram.waitingBotUrl, telegram.activeChannel]);

  useLayoutEffect(() => {
    if (telegramAllowed && telegram.waitingBotUrl && telegram.restoreFocus) {
      document.getElementById('telegram-login')?.focus({ preventScroll: true });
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
    ...landing,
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
  };
}

function WhatsAppActionLabel() {
  return (
    <>
      <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
        <use href="#icon-whatsapp" />
      </svg>
      {t('Open WhatsApp')}
    </>
  );
}

interface LandingHandoffProps {
  controller: ReturnType<typeof useAuthCardController>;
  channel: (typeof messengers)[number]['channel'];
}

function LandingHandoff({ controller, channel }: LandingHandoffProps) {
  const { language, telegram, displayedFeedback, dismissPrompt } = controller;
  const prompt = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!telegram.activeChannel) {
      void revealApp().then(() => {
        if (document.activeElement === document.body) {
          prompt.current?.focus({ preventScroll: true });
        }
      });
    }
  }, [telegram.activeChannel]);
  return (
    <AuthCard>
      <AuthHeader language={language} onOpenSettings={() => sessionStore.setSettingsOpen(true)} />
      <h1 id="auth-heading">
        {channel === 'whatsapp'
          ? t('Sign in')
          : messengers.find((item) => item.channel === channel)?.brand}
      </h1>
      {channel === 'whatsapp' && (
        <AuthIntro id="whatsapp-instructions">{t(whatsAppInstructions)}</AuthIntro>
      )}
      {channel === 'whatsapp' && !telegram.waitingBotUrl && (
        <WhatsAppAction
          type="button"
          id="whatsapp-start"
          aria-describedby="whatsapp-instructions"
          ref={prompt}
          aria-disabled={telegram.starting}
          onClick={() => void telegram.startSignIn(true, 'whatsapp')}
        >
          <WhatsAppActionLabel />
        </WhatsAppAction>
      )}
      {channel === 'whatsapp' && telegram.waitingBotUrl && (
        <WhatsAppAction
          as="a"
          id="telegram-login"
          aria-describedby="whatsapp-instructions"
          href={telegram.waitingBotUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          <WhatsAppActionLabel />
        </WhatsAppAction>
      )}
      {channel !== 'whatsapp' && telegram.waitingBotUrl && (
        <TelegramLogin
          id="telegram-login"
          class={cx(authSecondary, telegramWaiting)}
          href={telegram.waitingBotUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t(channel === 'discord' ? 'Open Discord' : 'Open Telegram')}
        </TelegramLogin>
      )}
      <AuthFeedback
        hidden={!displayedFeedback || controller.form.feedback?.key === whatsAppInstructions}
      >
        <p
          id="connection-message"
          role={controller.feedbackTone === 'error' ? 'alert' : 'status'}
          data-tone={controller.feedbackTone}
        >
          {displayedFeedback}
        </p>
      </AuthFeedback>
      <AuthActionRow>
        <AuthTextButton
          type="button"
          onClick={() => {
            dismissPrompt();
            telegram.cancel();
            requestAnimationFrame(() => document.getElementById(`${channel}-start`)?.focus());
          }}
        >
          {t('Cancel')}
        </AuthTextButton>
      </AuthActionRow>
      <LegalLinks className={cx(authLegal, 'auth-legal')} />
    </AuthCard>
  );
}

function AuthCardContent() {
  const controller = useAuthCardController();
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
  } = controller;

  if (telegramAllowed && controller.handoff) {
    return <LandingHandoff controller={controller} channel={controller.handoff} />;
  }
  return (
    <AuthCard>
      <AuthHeader language={language} onOpenSettings={() => sessionStore.setSettingsOpen(true)} />
      <h1 id="auth-heading">{t(headingCopyKey(form.mode, form.purpose))}</h1>
      {signedOut &&
        form.mode === 'complete' &&
        form.purpose === 'change_email' &&
        form.targetEmail && (
          <AuthIntro id="auth-target-email">
            <LocalizedText
              message="New email: {email}"
              slots={{ email: <strong>{form.targetEmail}</strong> }}
            />
          </AuthIntro>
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
        onRetry={() => void sessionStore.refresh()}
      />
    </AuthCard>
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
    <AuthCard>
      <AuthHeader
        language={getLanguage()}
        onOpenSettings={() => sessionStore.setSettingsOpen(true)}
      />
      <h1 id="auth-heading">{t('Create your account')}</h1>
      <AuthForm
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
      </AuthForm>
      <AuthActionRow>
        <AuthTextButton type="button" disabled={busy} onClick={() => void finish(false)}>
          {t('Cancel')}
        </AuthTextButton>
      </AuthActionRow>
      {error && (
        <AuthFeedback>
          <p role="alert" data-tone="error">
            {t(error)}
          </p>
        </AuthFeedback>
      )}
    </AuthCard>
  );
}

export function AuthScreen() {
  const agreementId = sessionStore.authBootstrap.value?.agreementId;
  const previousAgreement = useRef(agreementId);
  const phase = sessionStore.phase.value;
  useLayoutEffect(() => {
    if (agreementId) {
      recordAuthStep('agreement');
    }
    if (previousAgreement.current && !agreementId) {
      document.getElementById('telegram-start')?.focus();
    }
    previousAgreement.current = agreementId;
  }, [agreementId]);
  return (
    <ConnectionState id="connection-state" aria-live="polite" hidden={phase === 'authenticated'}>
      {phase === 'signed_out' && agreementId ? (
        <TelegramAgreement key={agreementId} agreementId={agreementId} />
      ) : (
        <AuthCardContent />
      )}
    </ConnectionState>
  );
}
