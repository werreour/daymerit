import { cx } from '@linaria/core';
import { useLayoutEffect, useMemo, useState } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import { t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import { RouteLink } from '../ui/RouteLink.js';
import * as styles from './FirstDayGuide.styles.js';
import type { ConnectChannel, Route } from './model.js';

type OnboardingHighlight = 'review' | 'rubric' | 'connections';

const DISMISSED_STORAGE_KEY = 'ritm-first-day-dismissed';
const MAX_DISMISSED_ACCOUNTS = 20;

function readDismissedAccounts(): string[] {
  try {
    const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function isFirstDayDismissed(accountId: string | undefined): boolean {
  if (!accountId) {
    return false;
  }
  return readDismissedAccounts().includes(accountId);
}

function dismissFirstDayAccount(accountId: string): void {
  try {
    const existing = readDismissedAccounts().filter((id) => id !== accountId);
    existing.push(accountId);
    const trimmed = existing.slice(-MAX_DISMISSED_ACCOUNTS);
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function useFirstDayState(accountId: string | undefined) {
  const storedDismissed = useMemo(() => isFirstDayDismissed(accountId), [accountId]);
  const [dismissedAccount, setDismissedAccount] = useState<string | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<OnboardingHighlight>('review');

  useLayoutEffect(() => {
    setActiveHighlight('review');
  }, [accountId]);

  const dismiss = () => {
    if (!accountId) {
      return;
    }
    dismissFirstDayAccount(accountId);
    setDismissedAccount(accountId);
    const fallbackFocus =
      document.getElementById('connections-trigger') ?? document.getElementById('pick-month');
    fallbackFocus?.focus({ preventScroll: true });
  };

  return {
    dismissed: Boolean(accountId && (storedDismissed || dismissedAccount === accountId)),
    activeHighlight,
    setActiveHighlight,
    dismiss,
  };
}

interface ConnectorOption {
  id: ConnectChannel;
  buttonId: string;
  title: string;
  subtitle: string;
}

const CONNECTOR_OPTIONS: readonly ConnectorOption[] = [
  {
    id: 'messengers',
    buttonId: 'first-day-connect-messengers',
    title: 'Messengers',
    subtitle: 'Telegram · WhatsApp · Discord',
  },
  {
    id: 'siri',
    buttonId: 'first-day-connect-siri',
    title: 'Apple Shortcuts & Siri',
    subtitle: 'iPhone · iPad · Apple Watch · Mac',
  },
  {
    id: 'mcp',
    buttonId: 'first-day-connect-mcp',
    title: 'AI connections',
    subtitle: 'ChatGPT · Grok · Claude · MCP',
  },
];

const HIGHLIGHT_OPTIONS: readonly { id: OnboardingHighlight; label: string; body: string }[] = [
  {
    id: 'review',
    label: 'Month & week review',
    body: 'Open Month or any highlighted week tab on the calendar to review totals, charts, and progress toward your target.',
  },
  {
    id: 'rubric',
    label: 'Scoring guide',
    body: 'Your personal rules live in the highlighted Scoring guide icon above. Your assistant reads and updates them as you log.',
  },
  {
    id: 'connections',
    label: 'Connections',
    body: 'Manage Telegram, Apple Shortcuts & Siri, and AI assistants any time from the highlighted Connections icon above.',
  },
];

function ConnectorStep({
  hasAnyConnector,
  onOpenChannel,
  onOpenConnections,
}: {
  hasAnyConnector: boolean;
  onOpenChannel: (channel: ConnectChannel) => void;
  onOpenConnections: () => void;
}) {
  return (
    <div id="first-day-connectors" class={styles.section}>
      <p class={styles.sectionLabel}>
        {t(hasAnyConnector ? '1. Channel connected' : '1. Connect a channel')}
      </p>
      {hasAnyConnector ? (
        <div id="first-day-connected-banner" class={styles.connectedBanner}>
          <p>{t('Connected — send your first activity to see it appear on your calendar.')}</p>
          <button type="button" class={styles.connectedAction} onClick={onOpenConnections}>
            {t('Connections')}
          </button>
        </div>
      ) : (
        <div class={styles.connectorList}>
          {CONNECTOR_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              id={option.buttonId}
              class={styles.connectorButton}
              onClick={() => onOpenChannel(option.id)}
            >
              <span class={styles.connectorButtonCopy}>
                <strong>{t(option.title)}</strong>
                <small>{option.subtitle}</small>
              </span>
              <svg class={icon} aria-hidden="true">
                <use href="#icon-next" />
              </svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FeatureTourStep({
  activeHighlight,
  monthRoute,
  weekRoute,
  rubricRoute,
  onSelectHighlight,
  onOpenConnections,
}: {
  activeHighlight: OnboardingHighlight;
  monthRoute: Route;
  weekRoute: Route;
  rubricRoute: Route;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onOpenConnections: () => void;
}) {
  const current =
    HIGHLIGHT_OPTIONS.find((item) => item.id === activeHighlight) ?? HIGHLIGHT_OPTIONS[0];
  return (
    <div id="first-day-highlights" class={styles.section}>
      <p class={styles.sectionLabel}>{t('2. Explore key views')}</p>
      <div class={styles.highlightTabs}>
        {HIGHLIGHT_OPTIONS.map((option) => {
          const active = option.id === activeHighlight;
          return (
            <button
              key={option.id}
              type="button"
              id={`first-day-highlight-${option.id}`}
              class={cx(styles.highlightChip, active && styles.highlightChipActive)}
              aria-pressed={active ? 'true' : 'false'}
              onClick={() => onSelectHighlight(option.id)}
            >
              {t(option.label)}
            </button>
          );
        })}
      </div>
      {current && (
        <div class={styles.highlightCard}>
          <p>{t(current.body)}</p>
          <div class={styles.highlightActions}>
            {current.id === 'review' && (
              <>
                <RouteLink
                  id="first-day-preview-month"
                  route={monthRoute}
                  className={styles.previewLink}
                >
                  {t('Month')}
                </RouteLink>
                <RouteLink
                  id="first-day-preview-week"
                  route={weekRoute}
                  className={styles.previewLink}
                >
                  {t('Week')}
                </RouteLink>
              </>
            )}
            {current.id === 'rubric' && (
              <RouteLink
                id="first-day-preview-rubric"
                route={rubricRoute}
                className={styles.previewLink}
              >
                {t('Scoring guide')}
              </RouteLink>
            )}
            {current.id === 'connections' && (
              <button
                id="first-day-preview-connections"
                type="button"
                class={styles.previewLink}
                onClick={onOpenConnections}
              >
                {t('Connections')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface FirstDayGuideProps {
  profile: Profile;
  activeHighlight: OnboardingHighlight;
  monthRoute: Route;
  weekRoute: Route;
  rubricRoute: Route;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onOpenChannel: (channel: ConnectChannel) => void;
  onOpenConnections: () => void;
  onDismiss: () => void;
}

export function FirstDayGuide({
  profile,
  activeHighlight,
  monthRoute,
  weekRoute,
  rubricRoute,
  onSelectHighlight,
  onOpenChannel,
  onOpenConnections,
  onDismiss,
}: FirstDayGuideProps) {
  const hasAnyConnector = Boolean(
    profile.telegram || profile.shortcut?.configured || profile.hasMcpConnection,
  );

  return (
    <aside id="first-day-guide" class={styles.guideAside} aria-labelledby="first-day-title">
      <div class={styles.headerRow}>
        <div class={styles.headerCopy}>
          <span class={styles.eyebrow}>{t('First day')}</span>
          <h2 id="first-day-title" class={styles.title}>
            {t('Nothing logged yet')}
          </h2>
        </div>
        <button
          id="first-day-dismiss"
          type="button"
          class={styles.dismissButton}
          aria-label={t('Close')}
          title={t('Close')}
          onClick={onDismiss}
        >
          ×
        </button>
      </div>
      <p class={styles.intro}>
        {t(
          'Log activities in a messenger, with Siri, or in your AI assistant — Daymerit scores and adds them to your calendar.',
        )}
      </p>
      <ConnectorStep
        hasAnyConnector={hasAnyConnector}
        onOpenChannel={onOpenChannel}
        onOpenConnections={onOpenConnections}
      />
      <FeatureTourStep
        activeHighlight={activeHighlight}
        monthRoute={monthRoute}
        weekRoute={weekRoute}
        rubricRoute={rubricRoute}
        onSelectHighlight={onSelectHighlight}
        onOpenConnections={onOpenConnections}
      />
    </aside>
  );
}
