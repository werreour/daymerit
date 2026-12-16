import { useEffect, useRef, useState } from 'preact/hooks';
import { deriveClientHash } from '../../shared/password-kdf.js';
import { pendingApproval, type Approval } from '../api/approval.js';
import { ApiError, errorMessage, requestJson } from '../api/transport.js';
import { getLocale, t } from '../i18n/register.js';
import { settingsDialog, settingsError, settingsNote } from '../settings/SettingsDialog.styles.js';
import { actionButton, dialogActions } from '../ui/controls.styles.js';
import { ModalSheet } from '../ui/ModalSheet.js';
import { z } from 'zod';
import {
  telegramPrompt,
  oauthTitle,
  oauthApprove,
  approvalForm,
} from './OAuthConsentDialog.styles.js';

const statusSchema = z.object({ status: z.enum(['pending', 'approved', 'denied', 'expired']) });

const approvalCopy = {
  telegram: {
    confirm: 'Confirm in Telegram',
    open: 'Open Telegram',
    declined: 'Approval was declined in Telegram.',
  },
  whatsapp: {
    confirm: 'Confirm in WhatsApp',
    open: 'Open WhatsApp',
    declined: 'Approval was declined in WhatsApp.',
  },
  discord: {
    confirm: 'Confirm in Discord',
    open: 'Open Discord',
    declined: 'Couldn’t complete Discord authorization. Please try again.',
  },
};
function TelegramApproval({ prompt }: { prompt: Approval }) {
  const [error, setError] = useState('');
  const { challenge, signal, cancel, complete } = prompt;
  useEffect(() => {
    if (!('botUrl' in challenge)) {
      return;
    }
    let timer: number;
    let failures = 0;
    const poll = async () => {
      try {
        const result = await requestJson(
          `/api/account/reauth/status?challenge=${challenge.challenge}`,
          { schema: statusSchema, expectedAccount: challenge.account, signal },
        );
        if (signal.aborted) {
          return;
        }
        failures = 0;
        if (result.status === 'approved') {
          complete();
          return;
        }
        if (result.status === 'pending' && Date.now() < challenge.expiresAt) {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        setError(
          result.status === 'denied'
            ? approvalCopy[challenge.channel].declined
            : 'This approval request has expired.',
        );
      } catch (reason) {
        if (signal.aborted) {
          return;
        }
        const temporary =
          reason instanceof ApiError
            ? reason.status >= 500
            : reason instanceof TypeError ||
              (reason instanceof DOMException && reason.name === 'TimeoutError');
        failures++;
        const delay = 1500 * failures;
        if (temporary && failures <= 2 && Date.now() + delay < challenge.expiresAt) {
          timer = window.setTimeout(poll, delay);
          return;
        }
        setError(errorMessage(reason));
      }
    };
    timer = window.setTimeout(poll, 1000);
    return () => clearTimeout(timer);
  }, [challenge, complete, signal]);
  if (!('botUrl' in challenge)) {
    return null;
  }
  return (
    <div class={telegramPrompt}>
      <p class={settingsNote}>{t(approvalCopy[challenge.channel].confirm)}</p>
      {error && (
        <p role="alert" class={settingsError}>
          {t(error)}
        </p>
      )}
      <div class={dialogActions}>
        <button type="button" onClick={cancel}>
          {t('Cancel')}
        </button>
        {!error && (
          <a class={actionButton} href={challenge.botUrl} target="_blank" rel="noopener noreferrer">
            {t(approvalCopy[challenge.channel].open)}
          </a>
        )}
      </div>
    </div>
  );
}

const emailCodeLabel = 'Enter the code sent to your current email. It expires in 10 minutes.';

function emailRetryTime(reason: unknown): string {
  if (!(reason instanceof ApiError) || reason.status !== 429 || !reason.retryAfterSeconds) {
    return '';
  }
  return new Date(Date.now() + reason.retryAfterSeconds * 1000).toLocaleTimeString(getLocale());
}

async function verifyPassword(prompt: Approval, value: string) {
  const { challenge, signal } = prompt;
  if (challenge.channel !== 'password') {
    return;
  }
  const clientHash = await deriveClientHash(value, challenge.salt);
  const result = await requestJson('/api/account/reauth', {
    method: 'POST',
    data: { clientHash },
    expectedAccount: challenge.account,
    signal,
    schema: statusSchema,
  });
  if (result.status === 'approved') {
    prompt.complete();
  }
}

function ProofForm({ prompt }: { prompt: Approval }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [retryTime, setRetryTime] = useState('');
  const { challenge, signal, cancel, complete } = prompt;
  const password = challenge.channel === 'password';
  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !value) {
      return;
    }
    setBusy(true);
    setError('');
    setRetryTime('');
    try {
      if (challenge.channel !== 'password') {
        const accepted = await prompt.verifyEmail?.(value.trim(), signal);
        if (accepted) {
          complete();
        } else if (!signal.aborted) {
          setBusy(false);
          setValue('');
          setError('Incorrect code. Try again.');
          input.current?.focus();
        }
        return;
      }
      await verifyPassword(prompt, value);
    } catch (reason) {
      if (!signal.aborted) {
        setBusy(false);
        const retry = password ? '' : emailRetryTime(reason);
        setRetryTime(retry);
        setValue(retry ? value : '');
        const wrongPassword =
          password &&
          reason instanceof ApiError &&
          reason.applicationCode === 'INVALID_CREDENTIALS';
        setError(wrongPassword ? 'Incorrect password.' : errorMessage(reason));
      }
    }
  }

  const fields = {
    ref: input,
    id: 'approval-proof',
    autoFocus: true,
    required: true,
    value,
    onInput: (event: Event) => {
      if (event.target instanceof HTMLInputElement) {
        setValue(event.target.value);
      }
    },
    readOnly: busy,
  };
  return (
    <form
      class={approvalForm}
      onSubmit={(e) => {
        void confirm(e);
      }}
    >
      <label for="approval-proof">{t(password ? 'Current password' : emailCodeLabel)}</label>
      {password ? (
        <input {...fields} type="password" autoComplete="current-password" maxLength={256} />
      ) : (
        <input {...fields} type="text" autoComplete="one-time-code" maxLength={10} />
      )}
      {error && (
        <p role="alert" class={settingsError}>
          {retryTime ? t('Too many requests. Try again at {time}.', { time: retryTime }) : t(error)}
        </p>
      )}
      <div class={dialogActions}>
        <button type="button" onClick={cancel}>
          {t('Cancel')}
        </button>
        <button type="submit" class={oauthApprove} disabled={busy || !value}>
          {t('Confirm')}
        </button>
      </div>
    </form>
  );
}

export function ApprovalDialog() {
  const prompt = pendingApproval.value;
  return (
    <ModalSheet
      id="approval-dialog"
      open={!!prompt}
      layer="top"
      className={settingsDialog}
      ariaLabelledBy="approval-title"
      onDismiss={prompt?.cancel}
    >
      <h2 id="approval-title" class={oauthTitle}>
        {t('Confirm your identity')}
      </h2>
      {prompt &&
        (prompt.challenge.channel === 'telegram' ||
        prompt.challenge.channel === 'whatsapp' ||
        prompt.challenge.channel === 'discord' ? (
          <TelegramApproval prompt={prompt} />
        ) : (
          <ProofForm key={prompt.challenge.channel} prompt={prompt} />
        ))}
    </ModalSheet>
  );
}
