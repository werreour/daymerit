import { SUPPORT_EMAIL } from '../site.js';
import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  accountDeleteConfirmationPhrase,
  isValidAccountDeleteConfirmation,
} from '../../shared/account-api.js';
import { SOURCE_URL } from '../../shared/config.js';
import { deleteAccount, type Profile } from '../api/account.js';
import { errorMessage } from '../api/transport.js';
import { languages, LocalizedText, t } from '../i18n/register.js';
import { useLanguagePersistence } from '../i18n/useLanguagePersistence.js';
import { navigationStore, sessionStore, type ProfileSetter } from '../stores/index.js';
import {
  icon,
  iconButton,
  inlineLink,
  legalLinks,
  sheetHandle,
  sourceLink,
} from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import { downloadMarkdownExport } from './data-export.js';
import { messengerNames } from './ConnectionList.js';
import { SettingsAccountSection } from './SettingsAccountSection.js';
import * as styles from './SettingsDialog.styles.js';
import { CalendarSettings } from './CalendarSettings.js';
import { ThemeSettings } from '../theme/ThemeControls.js';
import { TargetSettings } from './TargetSettings.js';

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
      <button
        id="download-data"
        class={styles.dataExportButton}
        type="button"
        disabled={exporting}
        onClick={onExport}
        aria-describedby="download-description"
      >
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        {t(exporting ? 'Preparing download…' : 'Download my data')}
      </button>
      <p id="download-description" class={styles.settingsNote}>
        {t('Activities and scoring guide as Markdown files in a ZIP.')}
      </p>
      <p
        id="export-status"
        class={cx(styles.settingsNote, styles.settingsError, styles.exportStatus)}
        role="alert"
      >
        {exportStatus}
      </p>
      <p class={styles.notice}>
        {t(
          "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data.",
        )}
      </p>
    </section>
  );
}

function DeleteAccountSection({
  language,
  detailsRef,
  confirmation,
  deleting,
  onInput,
  onSubmit,
}: {
  language: string;
  detailsRef: { current: HTMLDetailsElement | null };
  confirmation: string;
  deleting: boolean;
  onInput: (value: string) => void;
  onSubmit: (event: SubmitEvent) => void;
}) {
  const requiredPhrase = accountDeleteConfirmationPhrase(language);
  const canSubmit = !deleting && isValidAccountDeleteConfirmation(confirmation);
  return (
    <section
      id="delete-account-settings"
      class={cx(styles.settingsSection, styles.dangerSection)}
      aria-labelledby="delete-account-heading"
    >
      <details ref={detailsRef} id="delete-account-details" class={styles.dangerDisclosure}>
        <summary id="delete-account-toggle">
          <h3 id="delete-account-heading" class={styles.dangerTitle}>
            {t('Delete account')}
          </h3>
          <svg class={icon} aria-hidden="true">
            <use href="#icon-down" />
          </svg>
        </summary>
        <form id="delete-account-form" class={styles.deleteAccountForm} onSubmit={onSubmit}>
          <p class={styles.dangerWarning}>
            {t(
              'This permanently deletes your account, activities, scoring guide, and connections. Download your data first if you want a copy.',
            )}
          </p>
          <label htmlFor="delete-account-confirmation">
            <LocalizedText
              message="Type {phrase} to confirm."
              slots={{ phrase: <strong id="delete-account-phrase">{requiredPhrase}</strong> }}
            />
          </label>
          <input
            id="delete-account-confirmation"
            type="text"
            autoComplete="off"
            spellcheck={false}
            maxLength={200}
            placeholder={requiredPhrase}
            value={confirmation}
            onInput={(event) => onInput(event.currentTarget.value)}
          />
          <button
            id="delete-account-submit"
            type="submit"
            class={styles.dangerButton}
            disabled={!canSubmit}
          >
            {t(deleting ? 'Deleting…' : 'Delete account permanently')}
          </button>
        </form>
      </details>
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
      <a class={inlineLink} href={`mailto:${SUPPORT_EMAIL}`}>
        {SUPPORT_EMAIL}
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

function connectionSummary(profile: Profile) {
  const names = messengerNames(
    Boolean(profile.telegram),
    profile.whatsapp.linked,
    Boolean(profile.discord?.linked),
  );
  return (
    [names, profile.shortcut?.configured && 'Siri', profile.hasMcpConnection && t('AI connections')]
      .filter(Boolean)
      .join(' · ') || t('Messengers, Siri, and AI assistants')
  );
}

function SettingsLink({
  id,
  symbol,
  title,
  subtitle,
  onClick,
}: {
  id: string;
  symbol: string;
  title: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" id={id} class={styles.linkRow} onClick={onClick}>
      <svg class={icon} aria-hidden="true">
        <use href={symbol} />
      </svg>
      <span class={styles.rowCopy}>
        <span>{title}</span>
        {subtitle && <span>{subtitle}</span>}
      </span>
      <svg class={icon} aria-hidden="true">
        <use href="#icon-next" />
      </svg>
    </button>
  );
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
        setExportStatus(t(errorMessage(error), { email: SUPPORT_EMAIL }));
      }
    } finally {
      if (!signal.aborted) {
        setExporting(false);
      }
    }
  };

  return { exporting, exportStatus, resetExport, handleDataExport };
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

function useDeleteAccountAction(
  profile: Profile | null,
  signOut: () => Promise<void>,
  showError: (error: unknown) => void,
  accountLifetime: AbortLifetime,
) {
  const [confirmation, setConfirmation] = useState('');
  const [deleting, setDeleting] = useState(false);

  const resetDelete = useCallback(() => {
    setConfirmation('');
    setDeleting(false);
  }, []);

  const handleDeleteAccount = async (event: SubmitEvent) => {
    event.preventDefault();
    if (deleting || !profile || !isValidAccountDeleteConfirmation(confirmation)) {
      return;
    }
    const signal = accountLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    const accountId = profile.id;
    setDeleting(true);
    try {
      await deleteAccount({ confirmation, expectedAccount: accountId, signal });
      if (signal.aborted) {
        return;
      }
      await signOut().catch(() => sessionStore.refresh());
    } catch (error) {
      if (!signal.aborted && !isAbortError(error)) {
        showError(error);
      }
    } finally {
      if (!signal.aborted) {
        setDeleting(false);
      }
    }
  };

  return { confirmation, setConfirmation, deleting, resetDelete, handleDeleteAccount };
}

function useSettingsContentReset(
  open: boolean,
  hasProfile: boolean,
  languageDetailsRef: { current: HTMLDetailsElement | null },
  deleteDetailsRef: { current: HTMLDetailsElement | null },
  clearError: () => void,
  resetExport: () => void,
  resetDelete: () => void,
) {
  const wasOpenRef = useRef(false);
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      clearError();
      resetExport();
      resetDelete();
      if (languageDetailsRef.current) {
        languageDetailsRef.current.open = !hasProfile;
      }
      if (deleteDetailsRef.current) {
        deleteDetailsRef.current.open = false;
      }
    }
  }, [
    open,
    hasProfile,
    languageDetailsRef,
    deleteDetailsRef,
    clearError,
    resetExport,
    resetDelete,
  ]);
}

interface SettingsDialogContentProps {
  profile: Profile | null;
  language: string;
  open: boolean;
  signingOut: boolean;
  setProfile: ProfileSetter;
  signOut: () => Promise<void>;
  onClose: () => void;
  onOpenConnections: () => void;
}

function SettingsHeading({
  errorText,
  onClose,
}: {
  errorText: string | null;
  onClose: () => void;
}) {
  return (
    <div class={styles.settingsHeading} data-sheet-handle="">
      <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />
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

function useSettingsDialogState(props: SettingsDialogContentProps) {
  const { profile, open, signOut } = props;
  const languageDetailsRef = useRef<HTMLDetailsElement>(null);
  const deleteDetailsRef = useRef<HTMLDetailsElement>(null);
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
  const languageState = useLanguagePersistence({
    accountId: profile?.id ?? null,
    onError: showError,
  });
  const exportState = useDataExportAction(profile, openLifetime);
  const deleteState = useDeleteAccountAction(profile, signOut, showError, accountLifetime);
  const handleSignOut = useSignOutAction(signOut, showError, accountLifetime);

  useSettingsContentReset(
    open,
    Boolean(profile),
    languageDetailsRef,
    deleteDetailsRef,
    clearError,
    exportState.resetExport,
    deleteState.resetDelete,
  );

  return {
    languageDetailsRef,
    deleteDetailsRef,
    errorKey,
    accountLifetime,
    showError,
    languageState,
    exportState,
    deleteState,
    handleSignOut,
  };
}

function SettingsHelp({ lifetime }: { lifetime: AbortLifetime }) {
  return (
    <>
      <h3 class={styles.groupLabel}>{t('Help and about')}</h3>
      <SettingsLink
        id="settings-replay-first-day"
        symbol="#icon-replay"
        title={t('Replay tour')}
        onClick={() => {
          if (lifetime.isActive()) {
            navigationStore.restartFirstDay();
          }
        }}
      />
    </>
  );
}

function SettingsDialogContent(props: SettingsDialogContentProps) {
  const { profile, language, open, signingOut, setProfile, onClose, onOpenConnections } = props;
  const {
    languageDetailsRef,
    deleteDetailsRef,
    errorKey,
    accountLifetime,
    showError,
    languageState,
    exportState,
    deleteState,
    handleSignOut,
  } = useSettingsDialogState(props);

  return (
    <>
      <SettingsHeading errorText={errorKey} onClose={onClose} />
      {!profile && (
        <LanguageSection
          language={language}
          saving={languageState.languageSaving}
          detailsRef={languageDetailsRef}
          onSelect={(code) => void languageState.selectLanguage(code)}
        />
      )}
      <ThemeSettings />
      {profile && (
        <div class={styles.group} id="settings-connections-section">
          {open && <CalendarSettings key={profile.id} profile={profile} onError={showError} />}
          <TargetSettings profile={profile} open={open} onError={showError} />
          <SettingsLink
            id="settings-connections-link"
            symbol="#icon-connections"
            title={t('Connections')}
            subtitle={connectionSummary(profile)}
            onClick={() => {
              if (accountLifetime.isActive()) {
                onOpenConnections();
              }
            }}
          />
        </div>
      )}
      <h3 class={styles.groupLabel} hidden={!profile}>
        {t('Account and data')}
      </h3>
      <div class={styles.group} hidden={!profile}>
        <SettingsAccountSection
          profile={profile}
          open={open}
          onProfileChange={setProfile}
          onError={showError}
        />
        <DataSection
          hidden={!profile}
          exporting={exportState.exporting}
          exportStatus={exportState.exportStatus}
          onExport={() => void exportState.handleDataExport()}
        />
      </div>
      {profile && (
        <DeleteAccountSection
          language={language}
          detailsRef={deleteDetailsRef}
          confirmation={deleteState.confirmation}
          deleting={deleteState.deleting}
          onInput={deleteState.setConfirmation}
          onSubmit={(event) => void deleteState.handleDeleteAccount(event)}
        />
      )}
      {profile && <SettingsHelp lifetime={accountLifetime} />}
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
  const oauthRequest = sessionStore.oauthRequest.value;
  const urlOpen = navigationStore.activeModal.value === 'settings';
  const settingsOpen = (urlOpen || sessionStore.settingsOpen.value) && !oauthRequest;
  const signingOut = sessionStore.signingOut.value;
  const accountKey = profile?.id ?? 'signed-out';

  const handleClose = useCallback(() => {
    navigationStore.closeModal('settings');
  }, []);

  const handleOpenConnections = useCallback(() => {
    navigationStore.openModal('connections');
  }, []);

  return (
    <ModalSheet
      id="settings-dialog"
      open={settingsOpen}
      immediate={Boolean(oauthRequest)}
      useCloseWatcher={!urlOpen}
      className={cx(styles.settingsDialog, styles.stickyHeaderDialog)}
      ariaLabelledBy="settings-title"
      resetKey={accountKey}
      onDismiss={handleClose}
    >
      <SettingsDialogContent
        key={accountKey}
        profile={profile}
        language={language}
        open={settingsOpen}
        signingOut={signingOut}
        setProfile={sessionStore.setProfile}
        signOut={sessionStore.signOut}
        onClose={handleClose}
        onOpenConnections={handleOpenConnections}
      />
    </ModalSheet>
  );
}
