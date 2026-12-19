import { Icon } from '../ui/IconLibrary.js';
import { CancelButton, DangerConfirmButton } from '../ui/Confirmation.styles.js';
import { sessionStore } from '../stores/index.js';
import type { RefObject } from 'preact';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { APPLE_SHORTCUT_ORIGIN, APPLE_SHORTCUT_URL } from '../../browser/site.js';
import { SHORTCUT_MESSAGE_PATH, type ShortcutStatus } from '../../shared/shortcut-api.js';
import { formatUnixTimestamp } from './formatUnixTimestamp.js';
import type { Profile } from '../api/account.js';
import { issueShortcutToken, revokeShortcutToken } from '../api/shortcuts.js';
import { LocalizedText, t } from '../i18n/register.js';
import type { ProfileSetter } from '../stores/index.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import {
  ActionRow,
  ActiveMark,
  ConfirmBox,
  EndpointCopy,
  TokenCopy,
  EmbeddedActionButton,
  EmbeddedActions,
  EmbeddedBar,
  EmbeddedCode,
  EmbeddedDangerButton,
  EmbeddedHint,
  EmbeddedLabel,
  EmbeddedValueBox,
  EmbeddedValueMuted,
  EndpointRow,
  FieldLabel,
  NowrapDate,
  SetupBody,
  SetupDisclosure,
  SetupSteps,
  ShortcutEmbedded,
  ShortcutRowEmbedded,
} from './SettingsShortcutSection.styles.js';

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
    <ConfirmBox id="shortcut-confirm" role="alert">
      <p>{prompt}</p>
      <ActionRow>
        <DangerConfirmButton
          id="shortcut-confirm-button"
          type="button"
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </DangerConfirmButton>
        <CancelButton id="shortcut-cancel-button" type="button" disabled={busy} onClick={onCancel}>
          {t('Cancel')}
        </CancelButton>
      </ActionRow>
    </ConfirmBox>
  );
}

interface TokenRowProps {
  status: ShortcutStatus;
  timeZone: string | null | undefined;
  issuedToken: string | null;
  pendingConfirm: PendingAction;
  busy: boolean;
  accountId: string | undefined;
  onCreate: () => void;
  onRequestConfirm: (action: Exclude<PendingAction, null>) => void;
  onConfirm: () => void;
  onCancel: () => void;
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
    <EmbeddedValueBox id={showIssued ? 'shortcut-token-reveal' : 'shortcut-status-label'}>
      {showIssued && issuedToken ? (
        <EmbeddedCode ref={codeRef} id="shortcut-token-value">
          {issuedToken}
        </EmbeddedCode>
      ) : configured && createdText ? (
        <span>
          <ActiveMark aria-hidden="true">✓ </ActiveMark>
          <LocalizedText
            message="Active · Created {date}"
            slots={{ date: <NowrapDate>{createdText}</NowrapDate> }}
          />
        </span>
      ) : (
        <EmbeddedValueMuted>{t('No shortcut token yet.')}</EmbeddedValueMuted>
      )}
    </EmbeddedValueBox>
  );
}

function EmbeddedTokenActions({
  issuedToken,
  configured,
  busy,
  accountId,
  codeRef,
  onCreate,
  onRequestConfirm,
}: {
  issuedToken: string | null;
  configured: boolean;
  busy: boolean;
  accountId: string | undefined;
  codeRef: RefObject<HTMLElement | null>;
  onCreate: () => void;
  onRequestConfirm: (action: Exclude<PendingAction, null>) => void;
}) {
  return (
    <EmbeddedActions>
      {issuedToken && (
        <TokenCopy
          id="copy-shortcut-token"
          text={issuedToken}
          fallbackRef={codeRef}
          scope={accountId}
          feedbackMs={2000}
          label={t('Shortcut token')}
        />
      )}
      <EmbeddedActionButton
        id="shortcut-issue-button"
        type="button"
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
      </EmbeddedActionButton>
      {configured && (
        <EmbeddedDangerButton
          id="shortcut-revoke-button"
          type="button"
          disabled={busy}
          onClick={() => onRequestConfirm('revoke')}
        >
          {t('Revoke')}
        </EmbeddedDangerButton>
      )}
    </EmbeddedActions>
  );
}

function EmbeddedShortcutTokenRow({
  status,
  timeZone,
  issuedToken,
  pendingConfirm,
  busy,
  accountId,
  onCreate,
  onRequestConfirm,
  onConfirm,
  onCancel,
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
    <ShortcutRowEmbedded>
      <EmbeddedLabel>{t('Shortcut token')}</EmbeddedLabel>
      <EmbeddedBar>
        <EmbeddedTokenValue
          showIssued={showIssued}
          issuedToken={issuedToken}
          configured={status.configured}
          createdText={createdText}
          codeRef={codeRef}
        />
        <EmbeddedTokenActions
          issuedToken={issuedToken}
          configured={status.configured}
          busy={busy}
          accountId={accountId}
          codeRef={codeRef}

          onCreate={onCreate}
          onRequestConfirm={onRequestConfirm}
        />
      </EmbeddedBar>
      {showIssued && (
        <EmbeddedHint>{t('Shown once. Save this token in your Apple Shortcut now.')}</EmbeddedHint>
      )}
      {!showIssued && lastUsedText && (
        <EmbeddedHint>
          <LocalizedText
            message="Last used {date}"
            slots={{ date: <NowrapDate>{lastUsedText}</NowrapDate> }}
          />
        </EmbeddedHint>
      )}
      {pendingConfirm !== null && (
        <InlineConfirm
          pending={pendingConfirm}
          busy={busy}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      )}
    </ShortcutRowEmbedded>
  );
}

export function showAppleShortcutTemplate(): boolean {
  if (!APPLE_SHORTCUT_URL || !APPLE_SHORTCUT_ORIGIN || typeof location === 'undefined') {
    return false;
  }
  if (location.origin === APPLE_SHORTCUT_ORIGIN) {
    return true;
  }
  const localHost = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
  return localHost;
}

function ShortcutSetupDisclosure({
  endpointUrl,
  accountId,
}: {
  endpointUrl: string;
  accountId: string | undefined;
}) {
  const urlRef = useRef<HTMLElement>(null);
  return (
    <ShortcutRowEmbedded>
      <SetupDisclosure id="shortcut-setup-details">
        <summary>
          <span>{t('How to set up Apple Shortcuts')}</span>
          <Icon name="down" />
        </summary>
        <SetupBody>
          <div>
            <FieldLabel>{t('Endpoint URL')}</FieldLabel>
            <EndpointRow>
              <code ref={urlRef} id="shortcut-endpoint-url">
                {endpointUrl}
              </code>
              <EndpointCopy
                text={endpointUrl}
                scope={accountId}
                feedbackMs={2000}
                fallbackRef={urlRef}
                label={t('Endpoint URL')}
              />
            </EndpointRow>
          </div>
          <SetupSteps>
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
          </SetupSteps>
        </SetupBody>
      </SetupDisclosure>
    </ShortcutRowEmbedded>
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
  const endpointUrl = new URL(SHORTCUT_MESSAGE_PATH, location.origin).href;
  const hasTemplate = showAppleShortcutTemplate();

  return (
    <section id="shortcut-settings" hidden={!profile}>
      <ShortcutEmbedded>
        <EmbeddedShortcutTokenRow
          status={status}
          timeZone={profile?.time_zone}
          issuedToken={actions.issuedToken}
          pendingConfirm={actions.pendingConfirm}
          busy={actions.busy}
          accountId={profile?.id}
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
        />
        {!hasTemplate && (
          <ShortcutSetupDisclosure endpointUrl={endpointUrl} accountId={profile?.id} />
        )}
      </ShortcutEmbedded>
    </section>
  );
}
