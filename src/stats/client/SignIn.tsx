import { Button } from './controls.styles.js';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import * as z from 'zod';
import { deriveClientHash } from '../../shared/password-kdf.js';
import { statsText as t } from '../../shared/stats-copy.js';
import { SignInForm } from './SignIn.styles.js';

const start = z.object({ botUrl: z.url({ protocol: /^https$/, hostname: /^t\.me$/ }) });
const status = z.object({ status: z.enum(['pending', 'approved', 'denied', 'expired']) });
const salt = z.object({ salt: z.string() });

export async function authRequest(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`/api/auth/${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(data === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  if (!response.ok) {
    throw Error('Authentication failed');
  }
  return response.json();
}

function useTelegramApproval(telegram: string, onSuccess: () => void, onFailure: () => void) {
  useEffect(() => {
    if (!telegram) {
      return;
    }
    const polling = new AbortController();
    const { signal } = polling;
    let timer: number;
    let retry = true;
    const poll = async () => {
      try {
        const result = status.parse(await authRequest('status', undefined, signal));
        if (signal.aborted) {
          return;
        }
        if (result.status === 'approved') {
          onSuccess();
          return;
        }
        if (result.status === 'pending') {
          retry = true;
          timer = window.setTimeout(() => void poll(), 2500);
          return;
        }
      } catch {
        if (signal.aborted) {
          return;
        }
        // Switching to Telegram can briefly interrupt the browser connection.
        if (retry) {
          retry = false;
          timer = window.setTimeout(() => void poll(), 2500);
          return;
        }
      }
      onFailure();
    };
    void poll();
    return () => {
      polling.abort();
      window.clearTimeout(timer);
    };
  }, [telegram, onSuccess, onFailure]);
}

export function SignIn({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [telegram, setTelegram] = useState('');
  const current = useRef(new AbortController());
  useEffect(() => () => current.current.abort(), []);
  const onFailure = useCallback(() => {
    setFailed(true);
    setTelegram('');
  }, []);
  useTelegramApproval(telegram, onSuccess, onFailure);
  async function login(form?: HTMLFormElement) {
    setBusy(true);
    setFailed(false);
    const { signal } = current.current;
    try {
      if (!form) {
        const result = start.parse(await authRequest('request', { language: 'en' }, signal));
        setTelegram(result.botUrl);
        return;
      }
      const fields = new FormData(form);
      const email = z.string().trim().parse(fields.get('email'));
      const init = salt.parse(await authRequest('password-init', { email }, signal));
      const clientHash = await deriveClientHash(
        z.string().parse(fields.get('password')),
        init.salt,
      );
      await authRequest('login', { email, clientHash }, signal);
      if (!signal.aborted) {
        onSuccess();
      }
    } catch {
      if (!signal.aborted) {
        setFailed(true);
      }
    } finally {
      if (!signal.aborted) {
        setBusy(false);
      }
    }
  }
  return (
    <SignInForm
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && !telegram) {
          void login(event.currentTarget);
        }
      }}
    >
      <p role="status">{t('login')}</p>
      <label>
        Email
        <input type="email" name="email" required autoComplete="username" />
      </label>
      <label>
        Password
        <input type="password" name="password" required autoComplete="current-password" />
      </label>
      <Button type="submit" disabled={busy || !!telegram}>
        Sign in
      </Button>
      {telegram ? (
        <>
          <a href={telegram} target="_blank" rel="noopener noreferrer">
            Open Telegram to approve sign-in
          </a>
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        </>
      ) : (
        <Button type="button" onClick={() => void login()} disabled={busy}>
          Continue with Telegram
        </Button>
      )}
      {failed && <p role="alert">Could not sign in. Check your account and try again.</p>}
    </SignInForm>
  );
}
