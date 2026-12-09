import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { SOURCE_URL } from '../../shared/config.js';
import { updateProfile, type Profile } from '../api/account.js';
import { errorMessage } from '../api/transport.js';
import { getLanguage, languages, setLanguage, subscribeLanguage, t } from '../i18n/register.js';
import { navigationStore, sessionStore, type ProfileSetter } from '../stores/index.js';
import { icon, iconButton, inlineLink, legalLinks, sourceLink } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import { downloadMarkdownExport } from './data-export.js';
import { SettingsAccountSection } from './SettingsAccountSection.js';
import * as styles from './SettingsDialog.styles.js';
import { SettingsMcpSection } from './SettingsMcpSection.js';
import { TargetSettings } from './TargetSettings.js';

const CLOSE_ANIMATION_FALLBACK = 240;

function LanguageSection({
  language,
  saving,
  detailsRef,
  onSelect,
}: {
  language: string;
  saving: boolean;
  detailsRef: { current: HTMLDetailsElement | null };
  onSelect: (code: string) => void;
}) {
  const activeName = languages[language]?.[0] ?? '';
  return (
    <details ref={detailsRef} id="settings-language" class={styles.settingsLanguage}>
      <summary>
        <span>{t('Language')}</span>
        <span id="settings-language-value" class={styles.settingsLanguageValue}>
          {activeName}
        </span>
        <svg class={icon} aria-hidden="true">
          <use href="#icon-down" />
        </svg>
      </summary>
      <div
        id="language-options"
        class={styles.languageOptions}
        role="radiogroup"
        aria-label={t('Calendar language')}
      >
        {Object.entries(languages).map(([code, [name]]) => (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={code === language ? 'true' : 'false'}
            lang={code}
            disabled={saving}
            onClick={() => onSelect(code)}
          >
            {name}
          </button>
        ))}
      </div>
    </details>
  );
}

function DataSection({
  hidden,
  exporting,
  exportStatus,
  onExport,
}: {
  hidden: boolean;
  exporting: boolean;
  exportStatus: string;
  onExport: () => void;
}) {
  return (
    <section id="data-settings" class={styles.settingsSection} hidden={hidden}>
      <h3>{t('Your data')}</h3>
      <p class={styles.settingsNote}>
        {t('Download your activity log and scoring guide as Markdown files in a ZIP archive.')}
      </p>
      <button
        id="download-data"
        class={styles.dataExportButton}
        type="button"
        disabled={exporting}
        onClick={onExport}
      >
        {t(exporting ? 'Preparing download…' : 'Download Markdown files')}
      </button>
      <p
        id="export-status"
        class={cx(styles.settingsNote, styles.settingsError, styles.exportStatus)}
        role="alert"
      >
        {exportStatus}
      </p>
      <p class={styles.settingsNote}>
        {t(
          "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data.",
        )}
      </p>
    </section>
  );
}

function SettingsFooter({
  hidden,
  signingOut,
  onSignOut,
}: {
  hidden: boolean;
  signingOut: boolean;
  onSignOut: () => void;
}) {
  return (
    <footer id="settings-footer" class={styles.settingsFooter} hidden={hidden}>
      <a
        class={sourceLink}
        id="source-link"
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
        </svg>
        <span>{t('Source code')}</span>
      </a>
      <a class={inlineLink} href="mailto:help@daymerit.io">
        help@daymerit.io
      </a>
      <button
        type="button"
        id="sign-out"
        class={styles.signOutButton}
        disabled={signingOut}
        onClick={onSignOut}
      >
        {t('Sign out')}
      </button>
    </footer>
  );
}

interface CloseAnimationHandle {
  promise: Promise<void>;
  cancel: () => void;
}

function useAnimatedDialogClose(
  dialogRef: { current: HTMLDialogElement | null },
  onClosed: () => void,
) {
  const [closing, setClosing] = useState(false);
  const closeHandleRef = useRef<CloseAnimationHandle | null>(null);

  const cancelClose = useCallback(() => {
    closeHandleRef.current?.cancel();
    closeHandleRef.current = null;
  }, []);

  useEffect(() => cancelClose, [cancelClose]);

  const animateClose = useCallback((): Promise<void> => {
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open) {
      cancelClose();
      onClosed();
      return Promise.resolve();
    }
    if (closeHandleRef.current) {
      return closeHandleRef.current.promise;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.close();
      onClosed();
      return Promise.resolve();
    }
    setClosing(true);
    let cancel = () => {};
    const promise = new Promise<void>((resolve) => {
      let settled = false;
      const finish = (shouldClose: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(fallback);
        dialog.removeEventListener('animationend', ended);
        dialog.classList.remove('closing');
        if (closeHandleRef.current?.promise === promise) {
          closeHandleRef.current = null;
        }
        setClosing(false);
        if (shouldClose) {
          if (dialog.open) {
            dialog.close();
          }
          onClosed();
        }
        resolve();
      };
      const ended = (event: AnimationEvent) => {
        if (event.target === dialog && event.animationName === 'dialog-disappear') {
          finish(true);
        }
      };
      cancel = () => {
        finish(false);
      };
      dialog.classList.add('closing');
      dialog.addEventListener('animationend', ended);
      const fallback = setTimeout(() => finish(true), CLOSE_ANIMATION_FALLBACK);
    });
    closeHandleRef.current = { promise, cancel };
    return promise;
  }, [cancelClose, dialogRef, onClosed]);

  return { animateClose, cancelClose, closeHandleRef, closing };
}

function useLanguageSelection(
  profile: Profile | null,
  setProfile: ProfileSetter,
  showError: (error: unknown) => void,
  accountLifetime: AbortLifetime,
) {
  const [languageSaving, setLanguageSaving] = useState(false);
  const languageTokenRef = useRef(0);
  const languageVersionRef = useRef(0);

  useLayoutEffect(
    () =>
      subscribeLanguage(() => {
        languageVersionRef.current += 1;
      }),
    [],
  );

  const selectLanguage = async (code: string) => {
    if (languageSaving) {
      return;
    }
    const signal = accountLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    const token = ++languageTokenRef.current;
    const previous = getLanguage();
    const accountId = profile?.id ?? null;
    setLanguageSaving(true);
    setLanguage(code);
    const expectedVersion = languageVersionRef.current;
    try {
      if (accountId !== null) {
        await updateProfile({ language: code, expectedAccount: accountId, signal });
        if (signal.aborted || token !== languageTokenRef.current) {
          return;
        }
        setProfile((current) =>
          current.id === accountId ? { ...current, language: code } : current,
        );
      }
    } catch (error) {
      if (
        !signal.aborted &&
        !isAbortError(error) &&
        token === languageTokenRef.current &&
        languageVersionRef.current === expectedVersion &&
        getLanguage() === code
      ) {
        setLanguage(previous);
        showError(error);
      }
    } finally {
      if (!signal.aborted && token === languageTokenRef.current) {
        setLanguageSaving(false);
      }
    }
  };

  return { languageSaving, selectLanguage };
}

function useDataExportAction(profile: Profile | null, openLifetime: AbortLifetime) {
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  const resetExport = useCallback(() => {
    setExporting(false);
    setExportStatus('');
  }, []);

  const handleDataExport = async () => {
    if (exporting || !profile) {
      return;
    }
    const signal = openLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    const accountId = profile.id;
    setExporting(true);
    setExportStatus('');
    try {
      await downloadMarkdownExport(accountId, signal);
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        setExportStatus(t(errorMessage(error)));
      }
    } finally {
      if (!signal.aborted) {
        setExporting(false);
      }
    }
  };

  return { exporting, exportStatus, resetExport, handleDataExport };
}

function useSettingsDialogSync(
  dialogRef: { current: HTMLDialogElement | null },
  closeHandleRef: { current: CloseAnimationHandle | null },
  cancelClose: () => void,
  settingsOpen: boolean,
  accountKey: string,
) {
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (settingsOpen) {
      if (closeHandleRef.current) {
        cancelClose();
      }
      if (!dialog.open) {
        dialog.showModal();
        dialog.scrollTop = 0;
      }
    } else if (dialog.open && !closeHandleRef.current) {
      dialog.close();
    }
  }, [dialogRef, closeHandleRef, cancelClose, settingsOpen]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      dialog.scrollTop = 0;
    }
  }, [dialogRef, accountKey]);
}

function useSignOutAction(
  signOut: () => Promise<void>,
  showError: (error: unknown) => void,
  accountLifetime: AbortLifetime,
) {
  return async () => {
    const signal = accountLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    try {
      await signOut();
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        showError(error);
      }
    }
  };
}

function useSettingsContentReset(
  open: boolean,
  hasProfile: boolean,
  languageDetailsRef: { current: HTMLDetailsElement | null },
  clearError: () => void,
  resetExport: () => void,
) {
  const wasOpenRef = useRef(false);
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      clearError();
      resetExport();
      if (languageDetailsRef.current) {
        languageDetailsRef.current.open = !hasProfile;
      }
    }
  }, [open, hasProfile, languageDetailsRef, clearError, resetExport]);
}

interface SettingsDialogContentProps {
  profile: Profile | null;
  language: string;
  open: boolean;
  signingOut: boolean;
  setProfile: ProfileSetter;
  signOut: () => Promise<void>;
  onClose: () => Promise<void>;
  onOpenConnectGuide: () => void;
}

function SettingsHeading({
  errorText,
  onClose,
}: {
  errorText: string | null;
  onClose: () => void;
}) {
  return (
    <div class={styles.settingsHeading}>
      <div class={styles.settingsHeadingRow}>
        <h2 id="settings-title">{t('Settings')}</h2>
        <button
          class={cx(iconButton, styles.settingsClose)}
          id="settings-close"
          type="button"
          aria-label={t('Close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <p
        id="settings-error"
        class={cx(styles.settingsError, styles.settingsErrorBanner)}
        role="alert"
        hidden={!errorText}
      >
        {errorText ? t(errorText) : ''}
      </p>
    </div>
  );
}

function SettingsDialogContent({
  profile,
  language,
  open,
  signingOut,
  setProfile,
  signOut,
  onClose,
  onOpenConnectGuide,
}: SettingsDialogContentProps) {
  const languageDetailsRef = useRef<HTMLDetailsElement>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const accountLifetime = useAbortLifetime(true);
  const openLifetime = useAbortLifetime(open);

  const showError = useCallback(
    (error: unknown) => {
      if (!accountLifetime.isActive() || isAbortError(error)) {
        return;
      }
      setErrorKey(errorMessage(error));
    },
    [accountLifetime],
  );
  const clearError = useCallback(() => setErrorKey(null), []);
  const { languageSaving, selectLanguage } = useLanguageSelection(
    profile,
    setProfile,
    showError,
    accountLifetime,
  );
  const { exporting, exportStatus, resetExport, handleDataExport } = useDataExportAction(
    profile,
    openLifetime,
  );
  const handleSignOut = useSignOutAction(signOut, showError, accountLifetime);

  useSettingsContentReset(open, Boolean(profile), languageDetailsRef, clearError, resetExport);

  return (
    <>
      <SettingsHeading errorText={errorKey} onClose={() => void onClose()} />
      <LanguageSection
        language={language}
        saving={languageSaving}
        detailsRef={languageDetailsRef}
        onSelect={(code) => void selectLanguage(code)}
      />
      {profile && (
        <TargetSettings
          profile={profile}
          open={open}
          onProfileChange={setProfile}
          onError={showError}
        />
      )}
      <SettingsMcpSection
        profile={profile}
        open={open}
        onError={showError}
        onOpenGuide={() =>
          void onClose().then(() => {
            if (accountLifetime.isActive()) {
              onOpenConnectGuide();
            }
          })
        }
      />
      <SettingsAccountSection
        profile={profile}
        open={open}
        onProfileChange={setProfile}
        onError={showError}
      />
      <DataSection
        hidden={!profile}
        exporting={exporting}
        exportStatus={exportStatus}
        onExport={() => void handleDataExport()}
      />
      <nav class={cx(legalLinks, styles.settingsLegal, 'settings-legal')} aria-label="Daymerit">
        <a href="/landing">{t('About Daymerit')}</a>
        <a href="/terms">{t('Terms of use')}</a>
        <a href="/privacy">{t('Privacy')}</a>
      </nav>
      <SettingsFooter
        hidden={!profile}
        signingOut={signingOut}
        onSignOut={() => void handleSignOut()}
      />
    </>
  );
}

export function SettingsDialog() {
  const profile = sessionStore.profile.value;
  const language = sessionStore.language.value;
  const settingsOpen = sessionStore.settingsOpen.value;
  const signingOut = sessionStore.signingOut.value;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const markClosed = useCallback(() => sessionStore.setSettingsOpen(false), []);
  const { animateClose, cancelClose, closeHandleRef, closing } = useAnimatedDialogClose(
    dialogRef,
    markClosed,
  );
  const accountKey = profile?.id ?? 'signed-out';

  useSettingsDialogSync(dialogRef, closeHandleRef, cancelClose, settingsOpen, accountKey);

  return (
    <dialog
      ref={dialogRef}
      id="settings-dialog"
      class={styles.settingsDialog}
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault();
        void animateClose();
      }}
      onClose={() => {
        cancelClose();
        markClosed();
      }}
    >
      <SettingsDialogContent
        key={accountKey}
        profile={profile}
        language={language}
        open={settingsOpen && !closing}
        signingOut={signingOut}
        setProfile={sessionStore.setProfile}
        signOut={sessionStore.signOut}
        onClose={animateClose}
        onOpenConnectGuide={navigationStore.openConnectGuide}
      />
    </dialog>
  );
}
