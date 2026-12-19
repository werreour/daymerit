import { cx } from '@linaria/core';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Profile } from '../api/account.js';
import { t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import { ExampleButtons, type TourExample } from './FirstDayExamples.js';
import * as styles from './FirstDayGuide.styles.js';
import type { ConnectChannel } from './model.js';

export type OnboardingHighlight = 'review' | 'rubric' | 'connections' | 'finish';

const DISMISSED_STORAGE_KEY = 'ritm-first-day-dismissed';
const TOUR_SEEN_STORAGE_KEY = 'ritm-first-day-tour-seen';
const MAX_STORED_ACCOUNTS = 20;

function readStoredAccounts(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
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

function setStoredAccount(key: string, accountId: string, present = true): void {
  try {
    const existing = readStoredAccounts(key).filter((id) => id !== accountId);
    if (present) {
      existing.push(accountId);
    }
    const trimmed = existing.slice(-MAX_STORED_ACCOUNTS);
    window.localStorage.setItem(key, JSON.stringify(trimmed));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function isFirstDayDismissed(accountId: string | undefined): boolean {
  if (!accountId) {
    return false;
  }
  return readStoredAccounts(DISMISSED_STORAGE_KEY).includes(accountId);
}

function isFirstDayTourSeen(accountId: string | undefined): boolean {
  if (!accountId) {
    return false;
  }
  return readStoredAccounts(TOUR_SEEN_STORAGE_KEY).includes(accountId);
}

export function qualifiesForFirstDay(profile: Profile | null, monthCount: number) {
  return Boolean(
    profile &&
    monthCount === 0 &&
    (!profile.telegram || !profile.email) &&
    !profile.shortcut?.configured &&
    !profile.hasMcpConnection,
  );
}

interface TourOrigin {
  top: number;
  highlight: OnboardingHighlight;
  preview: TourExample | undefined;
}

function restoreTourOrigin({ top, highlight, preview }: TourOrigin) {
  // The guide is remounted after an example, so the original node may be gone.
  const target =
    (preview && document.getElementById(`first-day-preview-${preview}`)) ??
    document.getElementById(`first-day-highlight-${highlight}`);
  window.scrollTo({ top: target ? top : 0, behavior: 'instant' });
  target?.focus({ preventScroll: true });
}

export function useFirstDayState(accountId: string | undefined, eligible: boolean, ready: boolean) {
  const origin = useRef<TourOrigin | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [seen, setSeen] = useState(false);
  const [activeHighlight, setHighlight] = useState<OnboardingHighlight>('review');
  const [example, setExample] = useState<TourExample | null>(null);
  const [tour, setTour] = useState<'automatic' | 'manual' | null>(null);

  useLayoutEffect(() => {
    origin.current = null;
    setDismissed(isFirstDayDismissed(accountId));
    setSeen(isFirstDayTourSeen(accountId));
    setHighlight('review');
    setExample(null);
    setTour(null);
  }, [accountId]);

  useLayoutEffect(() => {
    // Navigating away during the exit fade cancels the pending scroll restoration.
    if (!ready && !tour) {
      origin.current = null;
    }
    if (!eligible && tour === 'automatic') {
      setTour(null);
    }
    if (!accountId || !eligible || !ready || dismissed || seen || tour) {
      return undefined;
    }
    const frame = requestAnimationFrame(() => setTour('automatic'));
    return () => cancelAnimationFrame(frame);
  }, [accountId, eligible, ready, dismissed, seen, tour]);

  const selectHighlight = (highlight: OnboardingHighlight, preview: TourExample | null = null) => {
    setHighlight(highlight);
    setExample(preview);
  };

  const openSpotlight = (highlight: OnboardingHighlight, preview?: TourExample) => {
    // A replay during the exit fade still belongs to the original scroll position.
    origin.current ??= { top: window.scrollY, highlight, preview };
    selectHighlight(highlight, preview);
    setTour('manual');
  };

  const restart = () => {
    if (accountId && eligible && dismissed) {
      setStoredAccount(DISMISSED_STORAGE_KEY, accountId, false);
      setDismissed(false);
    }
    selectHighlight('review');
    setTour('manual');
  };

  const restorePosition = (interrupted: boolean) => {
    // A sheet may temporarily hide a tour that will resume when it closes.
    if (tour) {
      return;
    }
    const saved = origin.current;
    origin.current = null;
    if (saved && !interrupted) {
      restoreTourOrigin(saved);
    }
  };

  const completeTour = () => {
    if (accountId) {
      setStoredAccount(TOUR_SEEN_STORAGE_KEY, accountId);
    }
    setSeen(true);
    setTour(null);
  };

  const dismiss = () => {
    if (!accountId) {
      return;
    }
    setStoredAccount(DISMISSED_STORAGE_KEY, accountId);
    setDismissed(true);
    document.getElementById('first-day-replay')?.focus({ preventScroll: true });
  };

  return {
    dismissed,
    activeHighlight,
    spotlightOpen: tour !== null && ready,
    selectHighlight,
    example,
    setExample,
    openSpotlight,
    completeTour,
    restorePosition,
    restart,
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

export const HIGHLIGHT_OPTIONS: readonly {
  id: OnboardingHighlight;
  label: string;
  body: string;
  examples: readonly TourExample[];
}[] = [
  {
    id: 'review',
    examples: ['month', 'week', 'day'],
    label: 'Calendar overview',
    body: 'Choose Month, Week or Day to explore a calendar with sample activities.',
  },
  {
    id: 'rubric',
    examples: ['rubric'],
    label: 'Scoring guide',
    body: 'Open the highlighted Scoring guide to see your rules. Your assistant uses them to score activities and changes them only with your approval.',
  },
  {
    id: 'connections',
    examples: ['connections'],
    label: 'Connections',
    body: 'Manage Telegram, Apple Shortcuts & Siri, and AI assistants any time from the highlighted Connections icon above.',
  },
];

function ConnectorStep({
  onOpenChannel,
  connectedMessengers,
}: Pick<FirstDayGuideProps, 'onOpenChannel' | 'connectedMessengers'>) {
  return (
    <div id="first-day-connectors" class={styles.section}>
      <p class={styles.sectionLabel}>{t('1. Connect a channel')}</p>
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
              <small>
                {connectedMessengers && option.id === 'messengers'
                  ? `${connectedMessengers} · ${t('Connected')}`
                  : option.subtitle}
              </small>
            </span>
            <svg class={icon} aria-hidden="true">
              <use href="#icon-next" />
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

function FeatureTourStep({
  activeHighlight,
  onSelectHighlight,
}: {
  activeHighlight: OnboardingHighlight;
  onSelectHighlight: (highlight: OnboardingHighlight, example?: TourExample) => void;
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
            <ExampleButtons
              inGuide
              examples={current.examples}
              buttonClass={styles.previewLink}
              onSelect={(example) => onSelectHighlight(current.id, example)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export interface FirstDayGuideProps {
  connectedMessengers: string;
  activeHighlight: OnboardingHighlight;
  onSelectHighlight: (highlight: OnboardingHighlight, example?: TourExample) => void;
  onOpenChannel: (channel: ConnectChannel) => void;
  onDismiss: (() => void) | undefined;
}

export function FirstDayGuide({
  connectedMessengers,
  activeHighlight,
  onSelectHighlight,
  onOpenChannel,
  onDismiss,
}: FirstDayGuideProps) {
  return (
    <aside id="first-day-guide" class={styles.guideAside} aria-labelledby="first-day-title">
      <div class={styles.headerRow}>
        <div class={styles.headerCopy}>
          <span class={styles.eyebrow}>{t('First day')}</span>
          <h2 id="first-day-title" class={styles.title}>
            {t('Nothing logged yet')}
          </h2>
        </div>
        {onDismiss && (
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
        )}
      </div>
      <p class={styles.intro}>
        {t(
          'Log activities in a messenger, with Siri, or in your AI assistant — Daymerit scores and adds them to your calendar.',
        )}
      </p>
      <ConnectorStep onOpenChannel={onOpenChannel} connectedMessengers={connectedMessengers} />
      <FeatureTourStep activeHighlight={activeHighlight} onSelectHighlight={onSelectHighlight} />
    </aside>
  );
}
