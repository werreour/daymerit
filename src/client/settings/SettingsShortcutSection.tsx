import type { RefObject } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { SHORTCUT_MESSAGE_PATH, type ShortcutStatus } from '../../shared/shortcut-api.js';
import { isValidTimeZone } from '../../shared/time-zone.js';
import type { Profile } from '../api/account.js';
import { issueShortcutToken, revokeShortcutToken } from '../api/shortcuts.js';
import { getLocale, LocalizedText, t } from '../i18n/register.js';
import type { ProfileSetter } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import { settingsNote, settingsSection } from './SettingsDialog.styles.js';
import * as styles from './SettingsShortcutSection.styles.js';

const EMPTY_SHORTCUT_STATUS: ShortcutStatus = {
  configured: false,
  createdAt: null,
  lastUsedAt: null,
};

type PendingAction = 'rotate' | 'revoke' | null;

export interface SettingsShortcutSectionProps {
  profile: Profile | null;
  open: boolean;
  onProfileChange: ProfileSetter;
  onError: (error: unknown) => void;
}

function formatUnixTimestamp(epochSeconds: number, timeZone: string | null | undefined): string {
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC';
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tz,
  }).format(new Date(epochSeconds * 1000));
}

function selectElementText(node: HTMLElement | null): void {
  if (!node) {
    return;
  }
  const selection = window.getSelection();
  if (!selection) {
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
}

function useCopyText() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const copy = useCallback(
    async (key: string, value: string, fallbackRef: RefObject<HTMLElement | null>) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          setCopiedKey((current) => (current === key ? null : current));
        }, 2000);
      } catch {
        setCopiedKey(null);
        selectElementText(fallbackRef.current);
      }
    },
    [],
  );

  return { copiedKey, copy };
}

function IssuedTokenCard({
  token,
  copied,
  onCopy,
}: {
  token: string;
  copied: boolean;
  onCopy: (codeRef: RefObject<HTMLElement | null>) => void;
}) {
  const codeRef = useRef<HTMLElement>(null);
  return (
    <div id="shortcut-token-reveal" class={styles.tokenCard}>
      <div class={styles.tokenHeader}>
        <span>{t('Shortcut token')}</span>
        <button
          id="copy-shortcut-token"
          type="button"
          aria-label={t('Copy: {label}', { label: t('Shortcut token') })}
          onClick={() => onCopy(codeRef)}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      <code ref={codeRef} id="shortcut-token-value" class={styles.tokenValue}>
        {token}
      </code>
      <p class={styles.tokenHint} role="status">
        {t('Shown once. Save this token in your Apple Shortcut now.')}
      </p>
    </div>
  );
}

function ShortcutSetupDisclosure({
  endpointUrl,
  copied,
  onCopyUrl,
}: {
  endpointUrl: string;
  copied: boolean;
  onCopyUrl: (codeRef: RefObject<HTMLElement | null>) => void;
}) {
  const urlRef = useRef<HTMLElement>(null);
  return (
    <details id="shortcut-setup-details" class={styles.setupDisclosure}>
      <summary>
        <span>{t('How to set up Apple Shortcuts')}</span>
        <svg class={icon} aria-hidden="true">
          <use href="#icon-down" />
        </svg>
      </summary>
      <div class={styles.setupBody}>
        <div>
          <strong>{t('Endpoint URL')}</strong>
          <div class={styles.endpointRow}>
            <code ref={urlRef} id="shortcut-endpoint-url">
              {endpointUrl}
            </code>
            <button
              id="copy-shortcut-url"
              type="button"
              aria-label={t('Copy: {label}', { label: t('Endpoint URL') })}
              onClick={() => onCopyUrl(urlRef)}
            >
              {copied ? t('Copied') : t('Copy')}
            </button>
          </div>
        </div>
        <ol class={styles.setupSteps}>
          <li>{t('Add “Ask for Input” (Text).')}</li>
          <li>
            {t(
              'Add “Get Contents of URL”: set Method to POST, add header Authorization: Bearer <token>, and set Request Body to JSON with field text = Provided Input.',
            )}
          </li>
          <li>{t('Add “Get Dictionary Value” for key reply.')}</li>
          <li>{t('Add “Show Result” with that value.')}</li>
        </ol>
      </div>
    </details>
  );
}

function ConfirmShortcutAction({
  action,
  busy,
  onConfirm,
  onCancel,
}: {
  action: Exclude<PendingAction, null>;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const message =
    action === 'rotate'
      ? t('This replaces your current shortcut token and breaks existing shortcuts until updated.')
      : t('This disables your current shortcut token immediately.');
  const label = action === 'rotate' ? t('Regenerate token') : t('Revoke');
  return (
    <div id="shortcut-confirm" class={styles.confirmBox} role="alert">
      <p>{message}</p>
      <div class={styles.confirmActions}>
        <button id="shortcut-confirm-button" type="button" disabled={busy} onClick={onConfirm}>
          {label}
        </button>
        <button id="shortcut-cancel-button" type="button" disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  );
}

function useShortcutActions(
  open: boolean,
  accountId: string | undefined,
  onProfileChange: ProfileSetter,
  onError: (error: unknown) => void,
) {
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingAction>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const active = open && Boolean(accountId);
  const lifetime = useAbortLifetime(active);

  useEffect(() => {
    setIssuedToken(null);
    setPendingConfirm(null);
    busyRef.current = false;
    setBusy(false);
  }, [active, accountId]);

  const runMutation = useCallback(
    async (action: (id: string, signal: AbortSignal) => Promise<void>) => {
      if (!accountId || busyRef.current) {
        return;
      }
      const signal = lifetime.getSignal();
      busyRef.current = true;
      setBusy(true);
      try {
        await action(accountId, signal);
      } catch (error) {
        if (!signal.aborted && !isAbortError(error)) {
          onError(error);
        }
      } finally {
        busyRef.current = false;
        if (!signal.aborted) {
          setBusy(false);
        }
      }
    },
    [accountId, lifetime, onError],
  );

  const createOrRotate = useCallback(
    () =>
      runMutation(async (id, signal) => {
        const issued = await issueShortcutToken({ expectedAccount: id, signal });
        if (signal.aborted) {
          return;
        }
        const next: ShortcutStatus = {
          configured: true,
          createdAt: issued.createdAt,
          lastUsedAt: issued.lastUsedAt,
        };
        onProfileChange((current) =>
          current.id === id ? { ...current, shortcut: next } : current,
        );
        setPendingConfirm(null);
        setIssuedToken(issued.token);
      }),
    [onProfileChange, runMutation],
  );

  const revoke = useCallback(
    () =>
      runMutation(async (id, signal) => {
        const next = await revokeShortcutToken({ expectedAccount: id, signal });
        if (signal.aborted) {
          return;
        }
        onProfileChange((current) =>
          current.id === id ? { ...current, shortcut: next } : current,
        );
        setPendingConfirm(null);
        setIssuedToken(null);
      }),
    [onProfileChange, runMutation],
  );

  return { issuedToken, pendingConfirm, setPendingConfirm, busy, createOrRotate, revoke };
}

function ShortcutStatusRow({
  status,
  timeZone,
  busy,
  onPrimaryClick,
  onRevokeClick,
}: {
  status: ShortcutStatus;
  timeZone: string | null | undefined;
  busy: boolean;
  onPrimaryClick: () => void;
  onRevokeClick: () => void;
}) {
  return (
    <div class={styles.shortcutStatusRow}>
      <div class={styles.shortcutMeta}>
        <span id="shortcut-status-label">
          {status.configured && status.createdAt !== null ? (
            <LocalizedText
              message="Active · Created {date}"
              slots={{
                date: (
                  <span class={styles.nowrapDate}>
                    {formatUnixTimestamp(status.createdAt, timeZone)}
                  </span>
                ),
              }}
            />
          ) : (
            t('No shortcut token yet.')
          )}
        </span>
        {status.configured && status.lastUsedAt !== null && (
          <small>
            <LocalizedText
              message="Last used {date}"
              slots={{
                date: (
                  <span class={styles.nowrapDate}>
                    {formatUnixTimestamp(status.lastUsedAt, timeZone)}
                  </span>
                ),
              }}
            />
          </small>
        )}
      </div>
      <div class={styles.shortcutActions}>
        <button
          id="shortcut-issue-button"
          type="button"
          class={status.configured ? undefined : styles.primaryAction}
          disabled={busy}
          onClick={onPrimaryClick}
        >
          {status.configured ? t('Regenerate token') : t('Create shortcut token')}
        </button>
        {status.configured && (
          <button id="shortcut-revoke-button" type="button" disabled={busy} onClick={onRevokeClick}>
            {t('Revoke')}
          </button>
        )}
      </div>
    </div>
  );
}

export function SettingsShortcutSection({
  profile,
  open,
  onProfileChange,
  onError,
}: SettingsShortcutSectionProps) {
  const status = profile?.shortcut ?? EMPTY_SHORTCUT_STATUS;
  const { issuedToken, pendingConfirm, setPendingConfirm, busy, createOrRotate, revoke } =
    useShortcutActions(open, profile?.id, onProfileChange, onError);
  const { copiedKey, copy } = useCopyText();
  const endpointUrl = new URL(SHORTCUT_MESSAGE_PATH, location.origin).href;

  return (
    <section id="shortcut-settings" class={settingsSection} hidden={!profile}>
      <h3>{t('Apple Shortcuts & Siri')}</h3>
      <p class={settingsNote}>
        {t('Log activities with Siri or a quick shortcut on iPhone, iPad, Apple Watch, or Mac.')}
      </p>
      <ShortcutStatusRow
        status={status}
        timeZone={profile?.time_zone}
        busy={busy}
        onPrimaryClick={() => {
          if (status.configured) {
            setPendingConfirm('rotate');
            return;
          }
          void createOrRotate();
        }}
        onRevokeClick={() => setPendingConfirm('revoke')}
      />
      {pendingConfirm && (
        <ConfirmShortcutAction
          action={pendingConfirm}
          busy={busy}
          onConfirm={() => {
            void (pendingConfirm === 'rotate' ? createOrRotate() : revoke());
          }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
      {issuedToken && (
        <IssuedTokenCard
          token={issuedToken}
          copied={copiedKey === 'token'}
          onCopy={(ref) => {
            void copy('token', issuedToken, ref);
          }}
        />
      )}
      <ShortcutSetupDisclosure
        endpointUrl={endpointUrl}
        copied={copiedKey === 'url'}
        onCopyUrl={(ref) => {
          void copy('url', endpointUrl, ref);
        }}
      />
    </section>
  );
}
