import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { z } from 'zod';
import { getOAuthConsent, submitOAuthConsent, type OAuthConsentInfo } from '../api/connections.js';
import { errorMessage } from '../api/transport.js';
import { t } from '../i18n/register.js';
import { settingsDialog, settingsError, settingsNote } from '../settings/SettingsDialog.styles.js';
import { sessionStore, type OAuthRequest } from '../stores/index.js';
import { dialogActions } from '../ui/controls.styles.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import * as styles from './OAuthConsentDialog.styles.js';

function permissionLabel(scope: string): string {
  return t(
    scope === 'calendar:write'
      ? 'Create, edit and delete your events and scoring rules'
      : 'Read your calendar and scoring guide',
  );
}

function useOAuthSubmission(
  request: OAuthRequest | null,
  input: Record<string, string> | null,
  close: () => void,
  onError: (message: string) => void,
) {
  const [submitting, setSubmitting] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    setSubmitting(false);
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [request]);

  const submitDecision = useCallback(
    async (decision: 'approve' | 'deny') => {
      if (!input || !request) {
        close();
        return;
      }
      if (controllerRef.current) {
        return;
      }
      const controller = new AbortController();
      controllerRef.current = controller;
      let navigating = false;
      setSubmitting(true);
      try {
        const data = await submitOAuthConsent({
          input,
          decision,
          expectedAccount: request.profile.id,
          signal: controller.signal,
        });
        if (!controller.signal.aborted && sessionStore.oauthRequest.peek() === request) {
          navigating = true;
          location.assign(data.redirect);
        }
      } catch (error) {
        if (!controller.signal.aborted && sessionStore.oauthRequest.peek() === request) {
          if (decision === 'deny') {
            close();
          } else {
            onError(errorMessage(error));
          }
        }
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          if (!navigating) {
            setSubmitting(false);
          }
        }
      }
    },
    [input, request, close, onError],
  );
  return { submitting, submitDecision };
}

function useOAuthConsent(oauthRequest: OAuthRequest | null, closeOAuth: () => void) {
  const [info, setInfo] = useState<OAuthConsentInfo | null>(null);
  const [input, setInput] = useState<Record<string, string> | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const submission = useOAuthSubmission(oauthRequest, input, closeOAuth, setErrorKey);

  useEffect(() => {
    if (!oauthRequest) {
      setInfo(null);
      setInput(null);
      setErrorKey(null);
      return undefined;
    }
    const controller = new AbortController();
    setInfo(null);
    setInput(null);
    setErrorKey(null);
    const loadConsent = async () => {
      try {
        const { profile, raw } = oauthRequest;
        if (profile.email && !profile.emailVerified) {
          throw Error('Verify your email before continuing.');
        }
        const parsedInput = z.record(z.string(), z.string()).parse(JSON.parse(raw));
        const parsedInfo = await getOAuthConsent({
          query: parsedInput,
          expectedAccount: profile.id,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setInput(parsedInput);
          setInfo(parsedInfo);
        }
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) {
          setErrorKey(errorMessage(error));
        }
      }
    };
    void loadConsent();
    return () => {
      controller.abort();
    };
  }, [oauthRequest]);

  return { info, input, errorKey, ...submission };
}

function OAuthConsentDetails({
  info,
  accountLabel,
}: {
  info: OAuthConsentInfo;
  accountLabel: string;
}) {
  const scopes = [...new Set(info.scope.trim().split(/\s+/).filter(Boolean))];
  return (
    <>
      <p id="oauth-app-name" class={styles.oauthAppName}>
        {info.name}
      </p>
      <p id="oauth-account" class={cx(settingsNote, styles.oauthAccount)}>
        {accountLabel}
      </p>
      <ul id="oauth-permissions" class={styles.permissionList}>
        {scopes.map((scope) => (
          <li key={scope}>{permissionLabel(scope)}</li>
        ))}
      </ul>
      <div class={styles.oauthMeta}>
        <p class={settingsNote}>{t('You can disconnect this app at any time in Connections.')}</p>
        <p id="oauth-return-host" class={settingsNote}>
          {t('Return to {host}', { host: info.returnHost })}
        </p>
      </div>
    </>
  );
}

export function OAuthConsentDialog() {
  const oauthRequest = sessionStore.oauthRequest.value;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { info, input, errorKey, submitting, submitDecision } = useOAuthConsent(
    oauthRequest,
    sessionStore.closeOAuth,
  );

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (oauthRequest && !dialog.open) {
      dialog.showModal();
    } else if (!oauthRequest && dialog.open) {
      dialog.close();
    }
  }, [oauthRequest]);

  const accountLabel = oauthRequest ? oauthRequest.profile.email || t('Telegram account') : '';

  return (
    <dialog
      ref={dialogRef}
      id="oauth-dialog"
      class={settingsDialog}
      aria-labelledby="oauth-title"
      onCancel={(event) => {
        if (submitting) {
          event.preventDefault();
          return;
        }
        if (!input || errorKey) {
          return;
        }
        event.preventDefault();
        void submitDecision('deny');
      }}
      onClose={sessionStore.closeOAuth}
    >
      <h2 id="oauth-title" class={styles.oauthTitle}>
        {t('Connect to Daymerit')}
      </h2>
      {info && <OAuthConsentDetails info={info} accountLabel={accountLabel} />}
      <p
        id="oauth-error"
        class={cx(settingsError, styles.oauthError)}
        role="alert"
        hidden={!errorKey}
      >
        {errorKey ? t(errorKey) : ''}
      </p>
      <div class={dialogActions}>
        <button
          id="oauth-deny"
          type="button"
          disabled={submitting}
          onClick={() => {
            if (!input || errorKey) {
              sessionStore.closeOAuth();
            } else {
              void submitDecision('deny');
            }
          }}
        >
          {t('Cancel')}
        </button>
        <button
          id="oauth-approve"
          type="button"
          class={styles.oauthApprove}
          disabled={submitting || !info}
          onClick={() => {
            void submitDecision('approve');
          }}
        >
          {t('Allow access')}
        </button>
      </div>
    </dialog>
  );
}
