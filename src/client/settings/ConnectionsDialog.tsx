import { cx } from '@linaria/core';
import { useCallback } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore } from '../stores/index.js';
import { iconButton, sheetHandle } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import { ConnectionList } from './ConnectionList.js';
import * as styles from './SettingsDialog.styles.js';

function ConnectionsHeading({ onClose }: { onClose: () => void }) {
  return (
    <div class={styles.settingsHeading} data-sheet-handle="">
      <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />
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
    </div>
  );
}

function ConnectionsDialogContent({
  profile,
  onClose,
  onOpenChannel,
}: {
  profile: Profile | null;
  onClose: () => void;
  onOpenChannel: (channel: ConnectChannel) => void;
}) {
  const accountLifetime = useAbortLifetime(Boolean(profile));

  const openChannel = (channel: ConnectChannel) => {
    if (accountLifetime.isActive()) {
      onOpenChannel(channel);
    }
  };

  const telegramConnected = Boolean(profile?.telegram);
  const shortcutConfigured = Boolean(profile?.shortcut?.configured);

  return (
    <>
      <ConnectionsHeading onClose={onClose} />
      <ConnectionList
        telegramConnected={telegramConnected}
        discordConnected={Boolean(profile?.discord?.linked)}
        whatsappConnected={Boolean(profile?.whatsapp.linked)}
        shortcutConfigured={shortcutConfigured}
        onOpenChannel={openChannel}
      />
    </>
  );
}

export function ConnectionsDialog() {
  const profile = sessionStore.profile.value;
  const oauthRequest = sessionStore.oauthRequest.value;
  const isGuide = navigationStore.isGuide.value;
  const urlOpen = navigationStore.activeModal.value === 'connections';
  const connectionsOpen =
    (urlOpen || sessionStore.connectionsOpen.value) && Boolean(profile) && !oauthRequest;
  const accountKey = profile?.id ?? 'signed-out';

  const handleClose = useCallback(() => {
    navigationStore.closeModal('connections');
  }, []);

  const handleOpenChannel = useCallback((channel: ConnectChannel) => {
    sessionStore.setConnectionsOpen(false);
    navigationStore.openConnectGuide(channel, { returnTo: 'connections' });
  }, []);

  return (
    <ModalSheet
      id="connections-dialog"
      open={connectionsOpen}
      immediate={Boolean(oauthRequest) || !profile || isGuide}
      className={cx(styles.settingsDialog, styles.stickyHeaderDialog)}
      ariaLabelledBy="connections-title"
      resetKey={accountKey}
      onDismiss={handleClose}
    >
      <ConnectionsDialogContent
        key={accountKey}
        profile={profile}
        onClose={handleClose}
        onOpenChannel={handleOpenChannel}
      />
    </ModalSheet>
  );
}
