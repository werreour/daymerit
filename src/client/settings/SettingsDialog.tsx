import { ConnectionChoices } from './ConnectionsDialog.js';
import { SettingsHeading } from './SettingsHeading.js';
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
import { icon, inlineLink, legalLinks, sourceLink } from '../ui/controls.styles.js';
import { languageListMotion } from '../ui/LanguagePickerMenu.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import { downloadMarkdownExport } from './data-export.js';
import { SettingsAccountSection } from './SettingsAccountSection.js';
import * as styles from './SettingsDialog.styles.js';
import { CalendarSettings } from './CalendarSettings.js';
import { ThemeSettings } from '../theme/ThemeControls.js';
import { TargetSettings, targetSummary } from './TargetSettings.js';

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
        class={cx(styles.languageOptions, languageListMotion)}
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
    <section hidden={hidden}>
      <button
        id="download-data"
        class={styles.dataExportButton}
        type="button"
        disabled={exporting}
        onClick={onExport}
        aria-labelledby="download-title"
        aria-describedby="download-description"
      >
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        <span class={styles.rowCopy}>
          <span id="download-title">
            {t(exporting ? 'Preparing download…' : 'Download my data')}
          </span>
          <span id="download-description">
            {t('Activities and scoring guide as Markdown files in a ZIP.')}
          </span>
        </span>
      </button>
      <p
        id="export-status"
        class={cx(styles.settingsNote, styles.settingsError, styles.exportStatus)}
        role="alert"
      >
        {exportStatus}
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
          <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3m-10 0 1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7" />
          </svg>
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

function AccountHeading({ signingOut, onSignOut }: { signingOut: boolean; onSignOut: () => void }) {
  return (
    <div class={styles.accountHeading}>
      <h3 class={styles.groupLabel}>{t('Account and data')}</h3>
      <button
        type="button"
        id="sign-out"
        class={styles.signOutButton}
        disabled={signingOut}
        onClick={onSignOut}
      >
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5m5-5H9" />
        </svg>
        {t('Sign out')}
      </button>
    </div>
  );
}

function SettingsFooter({ hidden }: { hidden: boolean }) {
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
    </footer>
  );
}

function SettingsLink({
  id,
  symbol,
  title,
  subtitle,
  subtitleId,
  onClick,
}: {
  id: string;
  symbol: string;
  title: string;
  subtitle?: string;
  subtitleId?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" id={id} class={styles.linkRow} onClick={onClick}>
      <svg class={icon} aria-hidden="true">
        <use href={symbol} />
      </svg>
      <span class={styles.rowCopy}>
        <span>{title}</span>
        {subtitle && <span id={subtitleId}>{subtitle}</span>}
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

type SettingsPage = 'calendar' | 'target' | 'index' | 'connections';
const pageTitles = {
  connections: 'Connections',
  calendar: 'Date and time formats',
  target: 'Point target',
  index: 'Settings',
} as const;

// The dialog body unmounts on Close. Keep pending saves scoped to the account
// outside it so reopening cannot overwrite a change that is still in flight.
function usePendingSave(account: string) {
  const [owner, setOwner] = useState<string | null>(null);
  return {
    saving: owner === account,
    setSaving: (pending: boolean) =>
      setOwner((current) => (pending ? account : current === account ? null : current)),
  };
}

interface SettingsDialogContentProps {
  calendarSave: ReturnType<typeof usePendingSave>;
  targetSave: ReturnType<typeof usePendingSave>;
  page: SettingsPage;
  navigate: (page: SettingsPage) => void;
  profile: Profile | null;
  language: string;
  open: boolean;
  signingOut: boolean;
  setProfile: ProfileSetter;
  signOut: () => Promise<void>;
  onClose: () => void;
}

function useSettingsDialogState(props: SettingsDialogContentProps) {
  const { profile, open, signOut } = props;
  const languageDetailsRef = useRef<HTMLDetailsElement>(null);
  const deleteDetailsRef = useRef<HTMLDetailsElement>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const preferenceError = sessionStore.preferenceError.value;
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
  useLayoutEffect(clearError, [props.page, clearError]);
  const saving = props.calendarSave.saving || props.targetSave.saving;
  useLayoutEffect(() => {
    if (saving) {
      clearError();
    }
  }, [saving, clearError]);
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

  useLayoutEffect(() => {
    if (open && preferenceError) {
      setErrorKey(preferenceError);
      sessionStore.preferenceError.value = null;
    }
  }, [open, preferenceError]);

  return {
    languageDetailsRef,
    deleteDetailsRef,
    errorKey,
    accountLifetime,
    showSaveError: (error: unknown) => {
      if (profile && sessionStore.profile.peek()?.id === profile.id && !isAbortError(error)) {
        sessionStore.preferenceError.value = errorMessage(error);
      }
    },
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

function Preferences({
  profile,
  navigate,
}: Pick<SettingsDialogContentProps, 'navigate'> & { profile: Profile }) {
  return (
    <div class={styles.group} id="settings-connections-section">
      <SettingsLink
        id="calendar-toggle"
        symbol="#icon-settings-calendar"
        title={t('Date and time formats')}
        subtitle={t('Time zone and first day of the week')}
        onClick={() => navigate('calendar')}
      />
      <SettingsLink
        id="target-toggle"
        symbol="#icon-settings-target"
        title={t('Point target')}
        subtitleId="target-summary"
        subtitle={targetSummary(profile)}
        onClick={() => navigate('target')}
      />
      <SettingsLink
        id="settings-connections-link"
        symbol="#icon-connections"
        title={t('Connections')}
        subtitle={t('Messengers, Siri, and AI assistants')}
        onClick={() => navigate('connections')}
      />
    </div>
  );
}

function PreferenceForms({
  profile,
  open,
  page,
  navigate,
  onError,
  calendarSave,
  targetSave,
}: Pick<
  SettingsDialogContentProps,
  'open' | 'page' | 'navigate' | 'calendarSave' | 'targetSave'
> & {
  profile: Profile;
  onError: (error: unknown) => void;
}) {
  const fields = { profile, open, onError };
  if (page === 'calendar') {
    return <CalendarSettings {...fields} {...calendarSave} close={() => navigate('index')} />;
  }
  if (page === 'target') {
    return <TargetSettings {...fields} {...targetSave} />;
  }
  return null;
}

function SettingsDialogContent(props: SettingsDialogContentProps) {
  const { profile, language, open, page, navigate } = props;
  const state = useSettingsDialogState(props);
  return (
    <>
      <SettingsHeading
        id={page === 'connections' ? 'connections' : 'settings'}
        title={t(pageTitles[page])}
        onBack={page === 'index' ? undefined : () => navigate('index')}
        errorText={state.errorKey}
        onClose={props.onClose}
      />
      {profile && page === 'connections' && (
        <div id="connections-dialog">
          <ConnectionChoices profile={profile} />
        </div>
      )}
      {profile && <PreferenceForms {...props} profile={profile} onError={state.showSaveError} />}
      <div hidden={page !== 'index'} class={styles.index}>
        {!profile && (
          <LanguageSection
            language={language}
            saving={state.languageState.languageSaving}
            detailsRef={state.languageDetailsRef}
            onSelect={(code) => void state.languageState.selectLanguage(code)}
          />
        )}
        <ThemeSettings />
        {profile && <Preferences profile={profile} navigate={navigate} />}
        {profile && (
          <AccountHeading
            signingOut={props.signingOut}
            onSignOut={() => void state.handleSignOut()}
          />
        )}
        <section id="data-settings" hidden={!profile}>
          <div class={styles.group}>
            <SettingsAccountSection
              profile={profile}
              open={open}
              onProfileChange={props.setProfile}
              onError={state.showError}
            />
            <DataSection
              hidden={!profile}
              exporting={state.exportState.exporting}
              exportStatus={state.exportState.exportStatus}
              onExport={() => void state.exportState.handleDataExport()}
            />
            {profile && (
              <DeleteAccountSection
                language={language}
                detailsRef={state.deleteDetailsRef}
                confirmation={state.deleteState.confirmation}
                deleting={state.deleteState.deleting}
                onInput={state.deleteState.setConfirmation}
                onSubmit={(event) => void state.deleteState.handleDeleteAccount(event)}
              />
            )}
          </div>
          <p class={styles.notice}>
            {t(
              "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data.",
            )}
          </p>
        </section>
        {profile && <SettingsHelp lifetime={state.accountLifetime} />}
        <nav class={cx(legalLinks, styles.settingsLegal, 'settings-legal')} aria-label="Daymerit">
          <a href="/landing">{t('About Daymerit')}</a>
          <a href="/terms">{t('Terms of use')}</a>
          <a href="/privacy">{t('Privacy')}</a>
        </nav>
        <SettingsFooter hidden={!profile} />
      </div>
    </>
  );
}

function useSettingsPages(open: boolean, account: string, connections: boolean) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [localPage, setPage] = useState<SettingsPage>('index');
  const previous = useRef<SettingsPage>('index');
  const scroll = useRef(0);
  // Connections keeps its shareable URL and browser history inside the same sheet.
  const page = open ? (connections ? 'connections' : localPage) : previous.current;
  function navigate(next: SettingsPage) {
    if (next !== 'index') {
      scroll.current = sheetRef.current?.scrollTop ?? 0;
    }
    if (next === 'connections') {
      navigationStore.openModal('connections');
    } else if (connections) {
      navigationStore.closeModal('connections');
    } else {
      setPage(next);
    }
  }

  // Keep the current page rendered through the sheet's exit animation.
  useLayoutEffect(() => {
    if (open) {
      // The route transition already includes the restored sheet.
      previous.current = navigationStore.returningToConnections.peek() ? 'connections' : 'index';
      setPage('index');
    }
  }, [account, open]);
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const from = previous.current;
    previous.current = page;
    if (!sheet || !open || from === page) {
      return;
    }
    const back = page === 'index';
    sheet.scrollTop = back ? scroll.current : 0;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const body = sheet.querySelector(
        back ? `.${styles.index}` : '#calendar-settings, #target-settings, #connections-dialog',
      );
      body?.animate(
        [
          { opacity: 0, transform: `translateX(${back ? -18 : 22}px)` },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 190, easing: 'cubic-bezier(.22,1,.36,1)' },
      );
    }
    const trigger = from === 'connections' ? '#settings-connections-link' : `#${from}-toggle`;
    const backButton = page === 'connections' ? '#connections-back' : '#settings-back';
    sheet.querySelector<HTMLElement>(back ? trigger : backButton)?.focus({ preventScroll: true });
  }, [open, page]);
  return { sheetRef, page, navigate, reset: () => setPage('index') };
}

export function SettingsDialog() {
  const profile = sessionStore.profile.value;
  const language = sessionStore.language.value;
  const oauthRequest = sessionStore.oauthRequest.value;
  const modal = navigationStore.activeModal.value;
  const connections = modal === 'connections' && navigationStore.connectionsFromSettings.value;
  const urlOpen = modal === 'settings' || connections;
  const settingsOpen = (urlOpen || sessionStore.settingsOpen.value) && !oauthRequest;
  const signingOut = sessionStore.signingOut.value;
  const accountKey = profile?.id ?? 'signed-out';

  const calendarSave = usePendingSave(accountKey);
  const targetSave = usePendingSave(accountKey);
  const { sheetRef, page, navigate, reset } = useSettingsPages(
    settingsOpen,
    accountKey,
    connections,
  );
  const handleClose = () => {
    navigationStore.closeModal(connections ? 'connections' : 'settings', { dismissAll: true });
  };

  return (
    <ModalSheet
      id="settings-dialog"
      sheetRef={sheetRef}
      onEscape={page === 'index' ? handleClose : () => navigate('index')}
      open={settingsOpen}
      immediate={
        Boolean(oauthRequest) ||
        navigationStore.isGuide.value ||
        navigationStore.returningToConnections.value
      }
      useCloseWatcher={!urlOpen}
      className={cx(styles.settingsDialog, styles.stickyHeaderDialog)}
      ariaLabelledBy={page === 'connections' ? 'connections-title' : 'settings-title'}
      resetKey={accountKey}
      onDismiss={handleClose}
      onAfterClose={reset}
    >
      <SettingsDialogContent
        calendarSave={calendarSave}
        targetSave={targetSave}
        key={accountKey}
        page={page}
        navigate={navigate}
        profile={profile}
        language={language}
        open={settingsOpen}
        signingOut={signingOut}
        setProfile={sessionStore.setProfile}
        signOut={sessionStore.signOut}
        onClose={handleClose}
      />
    </ModalSheet>
  );
}
