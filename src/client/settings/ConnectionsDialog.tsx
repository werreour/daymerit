import { cx } from '@linaria/core';
import { useCallback } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore } from '../stores/index.js';
import { icon, iconButton, sheetHandle } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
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

interface ChannelEntry {
  id: ConnectChannel;
  buttonId: string;
  title: string;
  subtitle: string;
  status?: string | undefined;
  active?: boolean | undefined;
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

  const channels: readonly ChannelEntry[] = [
    {
      id: 'messengers',
      buttonId: 'connect-channel-messengers',
      title: t('Messengers'),
      subtitle: 'Telegram · WhatsApp · Discord',
      status: telegramConnected ? t('{name}: Connected', { name: 'Telegram' }) : undefined,
      active: telegramConnected,
    },
    {
      id: 'siri',
      buttonId: 'connect-channel-siri',
      title: t('Apple Shortcuts & Siri'),
      subtitle: 'iPhone · iPad · Apple Watch · Mac',
      status: shortcutConfigured ? t('Active') : undefined,
      active: shortcutConfigured,
    },
    {
      id: 'mcp',
      buttonId: 'connect-channel-mcp',
      title: t('AI connections'),
      subtitle: 'ChatGPT · Grok · Claude · MCP',
    },
  ];

  return (
    <>
      <ConnectionsHeading onClose={onClose} />
      <div class={styles.connectionsHubList}>
        {channels.map((channel) => (
          <button
            key={channel.id}
            type="button"
            id={channel.buttonId}
            class={styles.connectionsLinkCard}
            onClick={() => openChannel(channel.id)}
          >
            <span class={styles.connectionsLinkCopy}>
              <span class={styles.connectionsLinkTitle}>{channel.title}</span>
              <span class={styles.connectionsLinkSubtitle}>{channel.subtitle}</span>
              {channel.status && (
                <small
                  class={cx(
                    styles.connectionsLinkStatus,
                    channel.active && styles.connectionsLinkActive,
                  )}
                >
                  {channel.status}
                </small>
              )}
            </span>
            <svg class={icon} aria-hidden="true">
              <use href="#icon-next" />
            </svg>
          </button>
        ))}
      </div>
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
