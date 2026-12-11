import { cx } from '@linaria/core';
import { useCallback, useRef } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import { navigationStore, sessionStore } from '../stores/index.js';
import { icon, iconButton } from '../ui/controls.styles.js';
import { useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsDialog.styles.js';
import { useAnimatedDialogClose, useDialogModalSync } from './useDialogModal.js';

function ConnectionsHeading({ onClose }: { onClose: () => void }) {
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
  onClose: () => Promise<void>;
  onOpenChannel: (channel: ConnectChannel) => void;
}) {
  const accountLifetime = useAbortLifetime(Boolean(profile));
  const openingRef = useRef(false);

  const openChannel = (channel: ConnectChannel) => {
    if (openingRef.current) {
      return;
    }
    openingRef.current = true;
    void onClose().then(() => {
      openingRef.current = false;
      if (accountLifetime.isActive()) {
        onOpenChannel(channel);
      }
    });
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
      <ConnectionsHeading onClose={() => void onClose()} />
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
  const connectionsOpen = sessionStore.connectionsOpen.value && Boolean(profile);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const markClosed = useCallback(() => sessionStore.setConnectionsOpen(false), []);
  const { animateClose, cancelClose, closeHandleRef } = useAnimatedDialogClose(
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
        onClose={animateClose}
        onOpenChannel={navigationStore.openConnectGuide}
      />
    </dialog>
  );
}
