import { LegalLinks } from '../ui/LegalLinks.js';
import { ConnectionChoices } from './ConnectionsDialog.js';
import { SettingsHeading } from './SettingsHeading.js';
import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { type Profile } from '../api/account.js';
import { errorMessage } from '../api/transport.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore, type ProfileSetter } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { isAbortError, useAbortLifetime, type AbortLifetime } from '../ui/useAbortLifetime.js';
import { SettingsAccountSection } from './SettingsAccountSection.js';
import { dialogSurface } from '../ui/Dialog.styles.js';
import {
  AccountHeader,
  group,
  GroupLabel,
  index,
  Notice,
  settingsLegal,
  SignOutButton,
  stickyHeaderDialog,
} from './SettingsDialog.styles.js';
import { ThemeSettings } from '../theme/ThemeControls.js';

import { SettingsDelete } from './SettingsDelete.js';
import { DataSection } from './SettingsExport.js';
import { SettingsFooter } from './SettingsAbout.js';
import {
  LanguageSection,
  Preferences,
  PreferenceForms,
  SettingsHelp,
  usePendingSave,
  type SettingsPage,
} from './SettingsPreferences.js';
function AccountHeading({ signingOut, onSignOut }: { signingOut: boolean; onSignOut: () => void }) {
  return (
    <AccountHeader>
      <GroupLabel>{t('Account and data')}</GroupLabel>
      <SignOutButton type="button" id="sign-out" disabled={signingOut} onClick={onSignOut}>
        <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5m5-5H9" />
        </svg>
        {t('Sign out')}
      </SignOutButton>
    </AccountHeader>
  );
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

const pageTitles = {
  connections: 'Connections',
  calendar: 'Date and time formats',
  target: 'Point target',
  index: 'Settings',
} as const;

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
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const preferenceError = sessionStore.preferenceError.value;
  const accountLifetime = useAbortLifetime(true);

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
  useLayoutEffect(clearError, [props.page, open, clearError]);
  const saving = props.calendarSave.saving || props.targetSave.saving;
  useLayoutEffect(() => {
    if (saving) {
      clearError();
    }
  }, [saving, clearError]);
  const handleSignOut = useSignOutAction(signOut, showError, accountLifetime);

  useLayoutEffect(() => {
    if (open && preferenceError) {
      setErrorKey(preferenceError);
      sessionStore.preferenceError.value = null;
    }
  }, [open, preferenceError]);

  return {
    errorKey,
    accountLifetime,
    showSaveError: (error: unknown) => {
      if (profile && sessionStore.profile.peek()?.id === profile.id && !isAbortError(error)) {
        sessionStore.preferenceError.value = errorMessage(error);
      }
    },
    showError,
    handleSignOut,
  };
}

function SettingsDialogContent(props: SettingsDialogContentProps) {
  const { profile, language, open, page, navigate } = props;
  const state = useSettingsDialogState(props);
  return (
    <>
      <SettingsHeading
        active={open}
        id={page === 'connections' ? 'connections' : 'settings'}
        title={t(pageTitles[page])}
        onBack={page === 'index' ? undefined : () => navigate('index')}
        errorText={state.errorKey}
        onClose={props.onClose}
      />
      {profile && page === 'connections' && (
        <div id={open ? 'connections-dialog' : undefined}>
          <ConnectionChoices active={open} profile={profile} />
        </div>
      )}
      {profile && <PreferenceForms {...props} profile={profile} onError={state.showSaveError} />}
      <div hidden={page !== 'index'} class={index}>
        {!profile && <LanguageSection language={language} open={open} onError={state.showError} />}
        <ThemeSettings />
        {profile && <Preferences profile={profile} navigate={navigate} />}
        {profile && (
          <AccountHeading
            signingOut={props.signingOut}
            onSignOut={() => void state.handleSignOut()}
          />
        )}
        <section id="data-settings" hidden={!profile}>
          <div class={group}>
            <SettingsAccountSection
              profile={profile}
              open={open}
              onProfileChange={props.setProfile}
              onError={state.showError}
            />
            {profile && (
              <>
                <DataSection profile={profile} open={open} />
                <SettingsDelete
                  profile={profile}
                  language={language}
                  open={open}
                  signOut={props.signOut}
                  onError={state.showError}
                  lifetime={state.accountLifetime}
                />
              </>
            )}
          </div>
          <Notice>
            {t(
              "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data.",
            )}
          </Notice>
        </section>
        {profile && <SettingsHelp lifetime={state.accountLifetime} />}
        <LegalLinks className={cx(settingsLegal, 'settings-legal')} />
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
        back ? `.${index}` : '#calendar-settings, #target-settings, #connections-dialog',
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
  const settingsOpen = (urlOpen || (!profile && sessionStore.settingsOpen.value)) && !oauthRequest;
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
      className={cx(dialogSurface, stickyHeaderDialog)}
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
