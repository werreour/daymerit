import { cx } from '@linaria/core';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import * as styles from './SettingsDialog.styles.js';

interface ChannelEntry {
  id: ConnectChannel;
  buttonId: string;
  title: string;
  subtitle: string;
  status?: string | undefined;
  active?: boolean | undefined;
}

export function ConnectionList({
  telegramConnected,
  shortcutConfigured,
  onOpenChannel,
}: {
  telegramConnected: boolean;
  shortcutConfigured: boolean;
  onOpenChannel?: (channel: ConnectChannel) => void;
}) {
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
    <div class={styles.connectionsHubList}>
      {channels.map((channel) => {
        const copy = (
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
        );
        if (!onOpenChannel) {
          return (
            <div key={channel.id} class={styles.connectionsLinkCard}>
              {copy}
            </div>
          );
        }
        return (
          <button
            key={channel.id}
            type="button"
            id={channel.buttonId}
            class={styles.connectionsLinkCard}
            onClick={() => onOpenChannel(channel.id)}
          >
            {copy}
            <svg class={icon} aria-hidden="true">
              <use href="#icon-next" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
