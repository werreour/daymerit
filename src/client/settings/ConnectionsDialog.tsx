import { cx } from '@linaria/core';
import { useCallback } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore } from '../stores/index.js';
import { SettingsHeading } from './SettingsHeading.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import { ConnectionList } from './ConnectionList.js';
import * as styles from './SettingsDialog.styles.js';

export function ConnectionChoices({ profile }: { profile: Profile }) {
  const accountLifetime = useAbortLifetime();
  function openChannel(channel: ConnectChannel) {
    if (accountLifetime.isActive()) {
      sessionStore.setConnectionsOpen(false);
      navigationStore.openConnectGuide(channel, { returnTo: 'connections' });
    }
  }
  return (
    <ConnectionList
      telegramConnected={Boolean(profile.telegram)}
      discordConnected={Boolean(profile.discord?.linked)}
      whatsappConnected={Boolean(profile.whatsapp.linked)}
      shortcutConfigured={Boolean(profile.shortcut?.configured)}
      onOpenChannel={openChannel}
    />
  );
}

export function ConnectionsDialog() {
  const profile = sessionStore.profile.value;
  const oauthRequest = sessionStore.oauthRequest.value;
  const isGuide = navigationStore.isGuide.value;
  const urlOpen =
    navigationStore.activeModal.value === 'connections' &&
    !navigationStore.connectionsFromSettings.value;
  const connectionsOpen =
    (urlOpen || sessionStore.connectionsOpen.value) && Boolean(profile) && !oauthRequest;
  const handleClose = useCallback(() => {
    navigationStore.closeModal('connections');
  }, []);

  return (
    <ModalSheet
      id="connections-dialog"
      open={connectionsOpen}
      immediate={
        Boolean(oauthRequest) || !profile || isGuide || navigationStore.returningToConnections.value
      }
      className={cx(styles.settingsDialog, styles.stickyHeaderDialog)}
      ariaLabelledBy="connections-title"
      resetKey={profile?.id ?? 'signed-out'}
      onDismiss={handleClose}
    >
      <SettingsHeading id="connections" title={t('Connections')} onClose={handleClose} />
      {profile && <ConnectionChoices key={profile.id} profile={profile} />}
    </ModalSheet>
  );
}
