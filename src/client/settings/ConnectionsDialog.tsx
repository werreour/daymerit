import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import { errorMessage } from '../api/transport.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore, type ProfileSetter } from '../stores/index.js';
import { iconButton } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsDialog.styles.js';
import { SettingsMcpSection } from './SettingsMcpSection.js';
import { SettingsMessengersSection } from './SettingsMessengersSection.js';
import { SettingsShortcutSection } from './SettingsShortcutSection.js';
import { useAnimatedDialogClose, useDialogModalSync } from './useDialogModal.js';

function ConnectionsHeading({
  errorText,
  onClose,
}: {
  errorText: string | null;
  onClose: () => void;
}) {
  return (
    <div class={styles.settingsHeading}>
      <div class={styles.settingsHeadingRow}>
        <h2 id="connections-title">{t('Connections')}</h2>
        <button
          type="button"
          class={cx(iconButton, styles.settingsClose)}
          id="connections-close"
          aria-label={t('Close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <p
        id="connections-error"
        class={cx(styles.settingsError, styles.settingsErrorBanner)}
        role="alert"
        hidden={!errorText}
      >
        {errorText ? t(errorText) : ''}
      </p>
    </div>
  );
}

interface ConnectionsDialogContentProps {
  profile: Profile | null;
  open: boolean;
  setProfile: ProfileSetter;
  onClose: () => Promise<void>;
  onOpenConnectGuide: () => void;
}

function ConnectionsDialogContent({
  profile,
  open,
  setProfile,
  onClose,
  onOpenConnectGuide,
}: ConnectionsDialogContentProps) {
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const wasOpenRef = useRef(false);
  const accountLifetime = useAbortLifetime(Boolean(profile));

  const showError = useCallback(
    (error: unknown) => {
      if (!accountLifetime.isActive() || isAbortError(error)) {
        return;
      }
      setErrorKey(errorMessage(error));
    },
    [accountLifetime],
  );

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      setErrorKey(null);
    }
  }, [open]);

  return (
    <>
      <ConnectionsHeading errorText={errorKey} onClose={() => void onClose()} />
      <SettingsMessengersSection
        profile={profile}
        open={open}
        onProfileChange={setProfile}
        onError={showError}
      />
      <SettingsShortcutSection
        profile={profile}
        open={open}
        onProfileChange={setProfile}
        onError={showError}
      />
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
    </>
  );
}

export function ConnectionsDialog() {
  const profile = sessionStore.profile.value;
  const connectionsOpen = sessionStore.connectionsOpen.value && Boolean(profile);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const markClosed = useCallback(() => sessionStore.setConnectionsOpen(false), []);
  const { animateClose, cancelClose, closeHandleRef, closing } = useAnimatedDialogClose(
    dialogRef,
    markClosed,
  );
  const accountKey = profile?.id ?? 'signed-out';

  useDialogModalSync(dialogRef, closeHandleRef, cancelClose, connectionsOpen, accountKey);

  return (
    <dialog
      ref={dialogRef}
      id="connections-dialog"
      class={styles.settingsDialog}
      aria-labelledby="connections-title"
      onCancel={(event) => {
        event.preventDefault();
        void animateClose();
      }}
      onClose={() => {
        cancelClose();
        markClosed();
      }}
    >
      <ConnectionsDialogContent
        key={accountKey}
        profile={profile}
        open={connectionsOpen && !closing}
        setProfile={sessionStore.setProfile}
        onClose={animateClose}
        onOpenConnectGuide={navigationStore.openConnectGuide}
      />
    </dialog>
  );
}
