import type { RefObject } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  APPLE_SHORTCUT_ORIGIN,
  APPLE_SHORTCUT_URL,
  DEFAULT_PUBLIC_URL,
} from '../../shared/config.js';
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

function IssuedTokenBanner({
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
    <div id="shortcut-token-reveal" class={styles.tokenBanner}>
      <div class={styles.tokenRow}>
        <code ref={codeRef} id="shortcut-token-value" class={styles.tokenValue}>
          {token}
        </code>
        <button
          id="copy-shortcut-token"
          type="button"
          class={styles.copyButton}
          aria-label={t('Copy: {label}', { label: t('Shortcut token') })}
          onClick={() => onCopy(codeRef)}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      <p class={styles.tokenHint} role="status">
        {t('Shown once. Save this token in your Apple Shortcut now.')}
      </p>
    </div>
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
      <div class={styles.actionRow}>
        <button
          id="shortcut-confirm-button"
          type="button"
          class={styles.dangerConfirmButton}
          disabled={busy}
          onClick={onConfirm}
        >
          {label}
        </button>
        <button
          id="shortcut-cancel-button"
          type="button"
          class={styles.cancelButton}
          disabled={busy}
          onClick={onCancel}
        >
          {t('Cancel')}
        </button>
      </div>
    </div>
  );
}

function ShortcutTokenStatusHeader({
  status,
  timeZone,
}: {
  status: ShortcutStatus;
  timeZone: string | null | undefined;
}) {
  const createdAt = status.configured ? status.createdAt : null;
  const lastUsedAt = status.configured ? status.lastUsedAt : null;
  return (
    <div class={styles.shortcutHeader}>
      <span class={styles.fieldLabel}>{t('Shortcut token')}</span>
      {createdAt !== null ? (
        <p id="shortcut-status-label" class={styles.statusValue}>
          <LocalizedText
            message="Active · Created {date}"
            slots={{
              date: (
                <span class={styles.nowrapDate}>{formatUnixTimestamp(createdAt, timeZone)}</span>
              ),
            }}
          />{' '}
          <span class={styles.activeMark} aria-hidden="true">
            ✓
          </span>
        </p>
      ) : (
        <p id="shortcut-status-label" class={styles.emptyValue}>
          {t('No shortcut token yet.')}
        </p>
      )}
      {lastUsedAt !== null && (
        <p class={styles.statusSubtle}>
          <LocalizedText
            message="Last used {date}"
            slots={{
              date: (
                <span class={styles.nowrapDate}>{formatUnixTimestamp(lastUsedAt, timeZone)}</span>
              ),
            }}
          />
        </p>
      )}
    </div>
  );
}

function ShortcutTokenRow({
  status,
  timeZone,
  issuedToken,
  pendingConfirm,
  busy,
  copied,
  onCreate,
  onRequestConfirm,
  onConfirm,
  onCancel,
  onCopyToken,
}: {
  status: ShortcutStatus;
  timeZone: string | null | undefined;
  issuedToken: string | null;
  pendingConfirm: PendingAction;
  busy: boolean;
  copied: boolean;
  onCreate: () => void;
  onRequestConfirm: (action: Exclude<PendingAction, null>) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onCopyToken: (ref: RefObject<HTMLElement | null>) => void;
}) {
  const { configured } = status;
  return (
    <div class={styles.shortcutRow}>
      <ShortcutTokenStatusHeader status={status} timeZone={timeZone} />
      {issuedToken && !pendingConfirm && (
        <IssuedTokenBanner token={issuedToken} copied={copied} onCopy={onCopyToken} />
      )}
      {pendingConfirm ? (
        <ConfirmShortcutAction
          action={pendingConfirm}
          busy={busy}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      ) : (
        <div class={styles.actionRow}>
          <button
            id="shortcut-issue-button"
            type="button"
            class={configured ? styles.secondaryButton : styles.primaryButton}
            disabled={busy}
            onClick={() => {
              if (configured) {
                onRequestConfirm('rotate');
                return;
              }
              onCreate();
            }}
          >
            {configured ? t('Regenerate token') : t('Create shortcut token')}
          </button>
          {configured && (
            <button
              id="shortcut-revoke-button"
              type="button"
              class={styles.subtleDangerButton}
              disabled={busy}
              onClick={() => onRequestConfirm('revoke')}
            >
              {t('Revoke')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function showAppleShortcutTemplate(): boolean {
  if (!APPLE_SHORTCUT_URL || !APPLE_SHORTCUT_ORIGIN) {
    return false;
  }
  if (location.origin === APPLE_SHORTCUT_ORIGIN) {
    return true;
  }
  const isLocalPreview = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  return isLocalPreview && DEFAULT_PUBLIC_URL === APPLE_SHORTCUT_ORIGIN;
}

function ShortcutInstallRow({ emphasize }: { emphasize: boolean }) {
  if (!showAppleShortcutTemplate()) {
    return null;
  }
  return (
    <div class={styles.shortcutRow}>
      <div class={styles.installRow}>
        <a
          id="shortcut-install-link"
          class={`${emphasize ? styles.primaryButton : styles.secondaryButton} ${styles.installLink}`}
          href={APPLE_SHORTCUT_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>{t('Add to Apple Shortcuts')}</span>
          <span aria-hidden="true">↗</span>
        </a>
        <p class={styles.statusSubtle}>
          {t('Opens Apple Shortcuts and asks for your token once.')}
        </p>
      </div>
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
    <div class={styles.shortcutRow}>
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
                class={styles.copyButton}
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

  const requestConfirm = useCallback((action: Exclude<PendingAction, null>) => {
    setPendingConfirm(action);
  }, []);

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

  return {
    issuedToken,
    pendingConfirm,
    setPendingConfirm,
    requestConfirm,
    busy,
    createOrRotate,
    revoke,
  };
}

export function SettingsShortcutSection({
  profile,
  open,
  onProfileChange,
  onError,
}: SettingsShortcutSectionProps) {
  const status = profile?.shortcut ?? EMPTY_SHORTCUT_STATUS;
  const {
    issuedToken,
    pendingConfirm,
    setPendingConfirm,
    requestConfirm,
    busy,
    createOrRotate,
    revoke,
  } = useShortcutActions(open, profile?.id, onProfileChange, onError);
  const { copiedKey, copy } = useCopyText();
  const endpointUrl = new URL(SHORTCUT_MESSAGE_PATH, location.origin).href;

  return (
    <section id="shortcut-settings" class={settingsSection} hidden={!profile}>
      <h3>{t('Apple Shortcuts & Siri')}</h3>
      <p class={settingsNote}>
        {t('Log activities with Siri or a quick shortcut on iPhone, iPad, Apple Watch, or Mac.')}
      </p>
      <div class={styles.shortcutCard}>
        <ShortcutTokenRow
          status={status}
          timeZone={profile?.time_zone}
          issuedToken={issuedToken}
          pendingConfirm={pendingConfirm}
          busy={busy}
          copied={copiedKey === 'token'}
          onCreate={() => {
            void createOrRotate();
          }}
          onRequestConfirm={requestConfirm}
          onConfirm={() => {
            void (pendingConfirm === 'rotate' ? createOrRotate() : revoke());
          }}
          onCancel={() => setPendingConfirm(null)}
          onCopyToken={(ref) => {
            if (issuedToken) {
              void copy('token', issuedToken, ref);
            }
          }}
        />
        <ShortcutInstallRow emphasize={Boolean(issuedToken || status.configured)} />
        <ShortcutSetupDisclosure
          endpointUrl={endpointUrl}
          copied={copiedKey === 'url'}
          onCopyUrl={(ref) => {
            void copy('url', endpointUrl, ref);
          }}
        />
      </div>
    </section>
  );
}
