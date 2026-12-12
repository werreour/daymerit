import { sessionStore } from '../stores/index.js';
import type { RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { APPLE_SHORTCUT_ORIGIN, DEFAULT_PUBLIC_URL } from '../../shared/config.js';
import { SHORTCUT_MESSAGE_PATH, type ShortcutStatus } from '../../shared/shortcut-api.js';
import { isValidTimeZone } from '../../shared/time-zone.js';
import type { Profile } from '../api/account.js';
import { issueShortcutToken, revokeShortcutToken } from '../api/shortcuts.js';
import { getLocale, LocalizedText, t } from '../i18n/register.js';
import type { ProfileSetter } from '../stores/index.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsShortcutSection.styles.js';

const EMPTY_SHORTCUT_STATUS: ShortcutStatus = {
  configured: false,
  createdAt: null,
  lastUsedAt: null,
};

type PendingAction = 'rotate' | 'revoke' | null;

export interface SettingsShortcutSectionProps {
  profile: Profile | null;
  onProfileChange: ProfileSetter;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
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

function InlineConfirm({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: Exclude<PendingAction, null>;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const prompt =
    pending === 'rotate'
      ? t('Regenerating replaces your existing token immediately. Update your Apple Shortcut.')
      : t('Revoking disconnects your Apple Shortcut immediately until you create a new token.');
  const confirmLabel = pending === 'rotate' ? t('Regenerate token') : t('Revoke');

  return (
    <div id="shortcut-confirm" class={styles.confirmBox} role="alert">
      <p>{prompt}</p>
      <div class={styles.actionRow}>
        <button
          id="shortcut-confirm-button"
          type="button"
          class={styles.dangerConfirmButton}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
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

interface TokenRowProps {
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
}

function EmbeddedTokenValue({
  showIssued,
  issuedToken,
  configured,
  createdText,
  codeRef,
}: {
  showIssued: boolean;
  issuedToken: string | null;
  configured: boolean;
  createdText: string | null;
  codeRef: RefObject<HTMLElement | null>;
}) {
  return (
    <div
      id={showIssued ? 'shortcut-token-reveal' : 'shortcut-status-label'}
      class={styles.embeddedValueBox}
    >
      {showIssued && issuedToken ? (
        <code ref={codeRef} id="shortcut-token-value" class={styles.embeddedCode}>
          {issuedToken}
        </code>
      ) : configured && createdText ? (
        <span>
          <span class={styles.activeMark} aria-hidden="true">
            ✓{' '}
          </span>
          <LocalizedText
            message="Active · Created {date}"
            slots={{ date: <span class={styles.nowrapDate}>{createdText}</span> }}
          />
        </span>
      ) : (
        <span class={styles.embeddedValueMuted}>{t('No shortcut token yet.')}</span>
      )}
    </div>
  );
}

function EmbeddedTokenActions({
  showIssued,
  configured,
  busy,
  copied,
  codeRef,
  onCopyToken,
  onCreate,
  onRequestConfirm,
}: {
  showIssued: boolean;
  configured: boolean;
  busy: boolean;
  copied: boolean;
  codeRef: RefObject<HTMLElement | null>;
  onCopyToken: (ref: RefObject<HTMLElement | null>) => void;
  onCreate: () => void;
  onRequestConfirm: (action: Exclude<PendingAction, null>) => void;
}) {
  return (
    <div class={styles.embeddedActions}>
      {showIssued && (
        <button
          id="copy-shortcut-token"
          type="button"
          class={styles.embeddedActionButton}
          aria-label={t('Copy: {label}', { label: t('Shortcut token') })}
          onClick={() => onCopyToken(codeRef)}
        >
          {copied ? t('Copied') : t('Copy')}
        </button>
      )}
      <button
        id="shortcut-issue-button"
        type="button"
        class={styles.embeddedActionButton}
        disabled={busy}
        onClick={() => {
          if (configured) {
            onRequestConfirm('rotate');
          } else {
            onCreate();
          }
        }}
      >
        {configured ? t('Regenerate token') : t('Create shortcut token')}
      </button>
      {configured && (
        <button
          id="shortcut-revoke-button"
          type="button"
          class={styles.embeddedDangerButton}
          disabled={busy}
          onClick={() => onRequestConfirm('revoke')}
        >
          {t('Revoke')}
        </button>
      )}
    </div>
  );
}

function EmbeddedShortcutTokenRow({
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
}: TokenRowProps) {
  const codeRef = useRef<HTMLElement>(null);
  const createdText =
    status.configured && status.createdAt !== null
      ? formatUnixTimestamp(status.createdAt, timeZone)
      : null;
  const lastUsedText =
    status.configured && status.lastUsedAt !== null
      ? formatUnixTimestamp(status.lastUsedAt, timeZone)
      : null;
  const showIssued = Boolean(issuedToken);

  return (
    <div class={styles.shortcutRowEmbedded}>
      <span class={styles.embeddedLabel}>{t('Shortcut token')}</span>
      <div class={styles.embeddedBar}>
        <EmbeddedTokenValue
          showIssued={showIssued}
          issuedToken={issuedToken}
          configured={status.configured}
          createdText={createdText}
          codeRef={codeRef}
        />
        <EmbeddedTokenActions
          showIssued={showIssued}
          configured={status.configured}
          busy={busy}
          copied={copied}
          codeRef={codeRef}
          onCopyToken={onCopyToken}
          onCreate={onCreate}
          onRequestConfirm={onRequestConfirm}
        />
      </div>
      {showIssued && (
        <p class={styles.embeddedHint}>
          {t('Shown once. Save this token in your Apple Shortcut now.')}
        </p>
      )}
      {!showIssued && lastUsedText && (
        <p class={styles.embeddedHint}>
          <LocalizedText
            message="Last used {date}"
            slots={{ date: <span class={styles.nowrapDate}>{lastUsedText}</span> }}
          />
        </p>
      )}
      {pendingConfirm !== null && (
        <InlineConfirm
          pending={pendingConfirm}
          busy={busy}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      )}
    </div>
  );
}

export function showAppleShortcutTemplate(): boolean {
  if (typeof location === 'undefined') {
    return false;
  }
  if (location.origin === APPLE_SHORTCUT_ORIGIN) {
    return true;
  }
  const localHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  return localHost && DEFAULT_PUBLIC_URL === APPLE_SHORTCUT_ORIGIN;
}

function ShortcutSetupDisclosure({
  endpointUrl,
  copied,
  onCopyUrl,
}: {
  endpointUrl: string;
  copied: boolean;
  onCopyUrl: (ref: RefObject<HTMLElement | null>) => void;
}) {
  const urlRef = useRef<HTMLElement>(null);
  return (
    <div class={styles.shortcutRowEmbedded}>
      <details id="shortcut-setup-details" class={styles.setupDisclosure}>
        <summary>
          <span>{t('How to set up Apple Shortcuts')}</span>
          <svg class={icon} aria-hidden="true">
            <use href="#icon-down" />
          </svg>
        </summary>
        <div class={styles.setupBody}>
          <div>
            <span class={styles.fieldLabel}>{t('Endpoint URL')}</span>
            <div class={styles.endpointRow}>
              <code ref={urlRef} id="shortcut-endpoint-url">
                {endpointUrl}
              </code>
              <button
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
            <li>
              {t(
                'Create a shortcut in Apple Shortcuts and name it after the Siri phrase you want.',
              )}
            </li>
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
  accountId: string | undefined,
  onProfileChange: ProfileSetter,
  onError: (error: unknown) => void,
  onClearError?: () => void,
) {
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingAction>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const active = Boolean(accountId);
  const lifetime = useAbortLifetime(active);

  useLayoutEffect(() => {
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
      onClearError?.();
      const signal = lifetime.getSignal();
      busyRef.current = true;
      setBusy(true);
      try {
        await sessionStore.runProfileOperation(accountId, signal, (active) =>
          action(accountId, active),
        );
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
    [accountId, lifetime, onClearError, onError],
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
    requestConfirm: setPendingConfirm,
    busy,
    createOrRotate,
    revoke,
  };
}

export function SettingsShortcutSection({
  profile,
  onProfileChange,
  onError,
  onClearError,
}: SettingsShortcutSectionProps) {
  const status = profile?.shortcut ?? EMPTY_SHORTCUT_STATUS;
  const actions = useShortcutActions(profile?.id, onProfileChange, onError, onClearError);
  const { copiedKey, copy } = useCopyText();
  const endpointUrl = new URL(SHORTCUT_MESSAGE_PATH, location.origin).href;
  const hasTemplate = showAppleShortcutTemplate();

  return (
    <section id="shortcut-settings" hidden={!profile}>
      <div class={styles.shortcutEmbedded}>
        <EmbeddedShortcutTokenRow
          status={status}
          timeZone={profile?.time_zone}
          issuedToken={actions.issuedToken}
          pendingConfirm={actions.pendingConfirm}
          busy={actions.busy}
          copied={copiedKey === 'token'}
          onCreate={() => {
            void actions.createOrRotate();
          }}
          onRequestConfirm={actions.requestConfirm}
          onConfirm={() => {
            void (actions.pendingConfirm === 'rotate'
              ? actions.createOrRotate()
              : actions.revoke());
          }}
          onCancel={() => actions.setPendingConfirm(null)}
          onCopyToken={(ref) => {
            if (actions.issuedToken) {
              void copy('token', actions.issuedToken, ref);
            }
          }}
        />
        {!hasTemplate && (
          <ShortcutSetupDisclosure
            endpointUrl={endpointUrl}
            copied={copiedKey === 'url'}
            onCopyUrl={(ref) => {
              void copy('url', endpointUrl, ref);
            }}
          />
        )}
      </div>
    </section>
  );
}
