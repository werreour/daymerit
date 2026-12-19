import { pendingApproval } from '../api/approval.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { pendingChangeSchema } from '../../shared/account-api.js';
import { requestEmailChange } from '../api/account.js';
import { ApiError, errorMessage, requestJson } from '../api/transport.js';
import { getLanguage, t } from '../i18n/register.js';
import { dialogSurface, dialogError, dialogNote } from '../ui/Dialog.styles.js';

import { sessionStore } from '../stores/index.js';
import { DialogActions } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import { forgetChangeLocation, readChangeLocation } from './change-location.js';
import { ApprovalForm, OauthApprove, OauthTitle } from './OAuthConsentDialog.styles.js';

type Reference = NonNullable<ReturnType<typeof readChangeLocation>>;
const originalBrowser = 'Open this link in the browser where you requested the email change.';

function useChangeApproval(reference: Reference, account: string | null) {
  const { challenge } = reference;
  const [proof, setProof] = useState(reference.proof);
  const [target, setTarget] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const lifetime = useAbortLifetime();
  useEffect(() => {
    if (!account) {
      setError(originalBrowser);
      return;
    }
    const signal = lifetime.getSignal();
    void requestJson('/api/account/email/change/pending', {
      method: 'POST',
      data: { challenge },
      schema: pendingChangeSchema,
      expectedAccount: account,
      signal,
    })
      .then((pending) => {
        if (!signal.aborted) {
          setTarget(pending.target);
        }
      })
      .catch((reason) => {
        if (!signal.aborted) {
          setError(errorMessage(reason));
        }
      });
  }, [account, challenge, lifetime]);
  const confirm = async (event: SubmitEvent) => {
    event.preventDefault();
    const value = proof ?? code.trim();
    if (!account || !target || busy || sent || !value) {
      return;
    }
    const signal = lifetime.getSignal();
    setBusy(true);
    setError('');
    try {
      await requestEmailChange({
        email: target,
        language: getLanguage(),
        expectedAccount: account,
        signal,
        approval: { challenge, proof: value },
      });
      if (!signal.aborted) {
        forgetChangeLocation(challenge);
        setSent(true);
      }
    } catch (reason) {
      if (signal.aborted) {
        return;
      }
      if (!isAbortError(reason)) {
        setError(errorMessage(reason));
      }
      if (reason instanceof ApiError && reason.applicationCode === 'INVALID_APPROVAL_CODE') {
        setProof(undefined);
      }
      if (reason instanceof ApiError && reason.status === 410) {
        setTarget('');
      }
      setBusy(false);
    }
  };
  return { target, proof, code, setCode, error, busy, sent, confirm };
}

function ResumeChange({
  reference,
  account,
  close,
}: {
  reference: Reference;
  account: string | null;
  close: () => void;
}) {
  const { target, proof, code, setCode, error, busy, sent, confirm } = useChangeApproval(
    reference,
    account,
  );
  return (
    <ModalSheet
      id="resume-change"
      layer="top"
      open
      className={dialogSurface}
      ariaLabelledBy="change-title"
      onDismiss={close}
    >
      <OauthTitle id="change-title">{t(sent ? 'Check your new inbox' : 'Change email')}</OauthTitle>
      {!target && !error && <progress aria-labelledby="change-title" />}
      {target && (
        <p class={dialogNote} dir="auto">
          {t('New email: {email}', { email: target })}
        </p>
      )}
      {error && (
        <p role="alert" class={dialogError}>
          {t(error)}
        </p>
      )}
      {sent || !target ? (
        <DialogActions>
          <button type="button" onClick={close}>
            {t('Close')}
          </button>
        </DialogActions>
      ) : (
        <ApprovalForm onSubmit={(event) => void confirm(event)}>
          {!proof && (
            <>
              <label for="resume-code">
                {t('Enter the code sent to your current email. It expires in 10 minutes.')}
              </label>
              <input
                id="resume-code"
                type="text"
                autoComplete="one-time-code"
                maxLength={10}
                value={code}
                onInput={(event) => setCode(event.currentTarget.value)}
                readOnly={busy}
                required
              />
            </>
          )}
          <DialogActions>
            <button type="button" onClick={close}>
              {t('Cancel')}
            </button>
            <OauthApprove type="submit" disabled={busy || !(proof ?? code.trim())}>
              {t('Confirm')}
            </OauthApprove>
          </DialogActions>
        </ApprovalForm>
      )}
    </ModalSheet>
  );
}

export function EmailChangeRecovery() {
  const [reference, setReference] = useState(readChangeLocation);
  const [visit, setVisit] = useState(0);
  const account = sessionStore.profile.value?.id ?? null;
  const settled = sessionStore.bootSettled.value;
  const owner = useRef<string | null | undefined>(undefined);
  const switched = owner.current !== undefined && owner.current !== account;
  useEffect(() => {
    if (!reference || !settled) {
      return;
    }
    if (switched) {
      forgetChangeLocation(reference.challenge);
      setReference(null);
      owner.current = undefined;
      return;
    }
    owner.current = account;
  }, [account, settled, reference, switched]);
  useEffect(() => {
    const update = () => {
      owner.current = undefined;
      const current = readChangeLocation();
      if (current) {
        pendingApproval.peek()?.cancel();
        setVisit((value) => value + 1);
      }
      setReference(current);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  if (!settled || !reference || switched) {
    return null;
  }
  const close = () => {
    forgetChangeLocation(reference.challenge);
    setReference(null);
  };
  return (
    <ResumeChange
      key={`${visit}-${account}`}
      reference={reference}
      account={account}
      close={close}
    />
  );
}
