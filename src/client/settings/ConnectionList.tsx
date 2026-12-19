import { Icon } from '../ui/IconLibrary.js';
import { cx } from '@linaria/core';
import type { ConnectChannel } from '../calendar/model.js';
import { t } from '../i18n/register.js';
import {
  ConnectionsHubList,
  connectionsLinkActive,
  connectionsLinkCard,
  ConnectionsLinkCopy,
  ConnectionsLinkStatus,
  ConnectionsLinkSubtitle,
  ConnectionsLinkTitle,
} from './ConnectionList.styles.js';

interface ChannelEntry {
  id: ConnectChannel;
  buttonId: string;
  title: string;
  subtitle: string;
  status?: string | undefined;
  active?: boolean | undefined;
}

export function messengerNames(
  telegramConnected: boolean,
  whatsappConnected: boolean,
  discordConnected: boolean,
) {
  return [
    telegramConnected ? 'Telegram' : '',
    whatsappConnected ? 'WhatsApp' : '',
    discordConnected ? 'Discord' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
export function ConnectionList({
  telegramConnected,
  discordConnected = false,
  whatsappConnected = false,
  shortcutConfigured,
  onOpenChannel,
  active = true,
}: {
  telegramConnected: boolean;
  discordConnected?: boolean;
  whatsappConnected?: boolean;
  shortcutConfigured: boolean;
  active?: boolean;
  onOpenChannel?: (channel: ConnectChannel) => void;
}) {
  const names = messengerNames(telegramConnected, whatsappConnected, discordConnected);
  const channels: readonly ChannelEntry[] = [
    {
      id: 'messengers',
      buttonId: 'connect-channel-messengers',
      title: t('Messengers'),
      subtitle: 'Telegram · WhatsApp · Discord',
      status: names ? t('{name}: Connected', { name: names }) : undefined,
      active: Boolean(names),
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
    <ConnectionsHubList>
      {channels.map((channel) => {
        const copy = (
          <ConnectionsLinkCopy>
            <ConnectionsLinkTitle>{channel.title}</ConnectionsLinkTitle>
            <ConnectionsLinkSubtitle>{channel.subtitle}</ConnectionsLinkSubtitle>
            {channel.status && (
              <ConnectionsLinkStatus class={cx(channel.active && connectionsLinkActive)}>
                {channel.status}
              </ConnectionsLinkStatus>
            )}
          </ConnectionsLinkCopy>
        );
        if (!onOpenChannel) {
          return (
            <div key={channel.id} class={connectionsLinkCard}>
              {copy}
            </div>
          );
        }
        return (
          <button
            key={channel.id}
            type="button"
            id={active ? channel.buttonId : undefined}
            class={connectionsLinkCard}
            onClick={active ? () => onOpenChannel(channel.id) : undefined}
          >
            {copy}
            <Icon name="next" />
          </button>
        );
      })}
    </ConnectionsHubList>
  );
}
