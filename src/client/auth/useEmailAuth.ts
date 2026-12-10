import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { deriveClientHash } from '../../shared/password-kdf.js';
import {
  clearInspectedChallengeEmail,
  getInspectedChallengeEmail,
  initEmailPassword,
  resendEmailAuth,
  submitEmailFlow,
} from '../api/auth.js';
import { errorMessage } from '../api/transport.js';
import { getLanguage, t } from '../i18n/register.js';
import type { AuthBootstrap, AuthMode } from '../stores/session-store.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import {
  STRENGTH_LABELS,
  authEndpoint,
  deriveSubmissionHash,
  loadStrengthModule,
} from './auth-helpers.js';

export interface StrengthHint {
  text: string;
  score: number | null;
}

export type FeedbackTone = 'neutral' | 'error';

export interface AuthFeedback {
  key: string;
  tone: FeedbackTone;
}

interface EmailRequestState {
  generation: number;
  controller: AbortController | null;
  submitting: boolean;
  resending: boolean;
}

function clearEmailHash() {
  if (typeof location === 'undefined' || !location.hash) {
    return;
  }
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('email')) {
    return;
  }
  params.delete('email');
  const remaining = params.toString();
  const nextUrl = `${location.pathname}${location.search}${remaining ? `#${remaining}` : ''}`;
  history.replaceState(history.state, '', nextUrl);
}

export function usePasswordStrength(
  choosing: boolean,
  password: string,
  email: string,
  pendingEmail: string,
  language: string,
): StrengthHint {
  const [hint, setHint] = useState<StrengthHint>(() => ({
    text: t('Use an uncommon password or passphrase.'),
    score: null,
  }));
  const generationRef = useRef(0);

  useEffect(() => {
    if (choosing) {
      void loadStrengthModule().catch(() => {
        /* Submit shows a recoverable error if dictionaries cannot load. */
      });
    }
  }, [choosing]);

  useEffect(() => {
    if (!choosing) {
      return;
    }
    const generation = ++generationRef.current;
    if (!password) {
      setHint({ text: t('Use an uncommon password or passphrase.'), score: null });
      return;
    }
    if (password.length > 256) {
      setHint({ text: t('Use at most 256 characters.'), score: null });
      return;
    }
    const timer = setTimeout(() => {
      void loadStrengthModule()
        .then(({ checkPasswordStrength }) => {
          if (generation !== generationRef.current) {
            return;
          }
          const { score } = checkPasswordStrength(password, [pendingEmail, email]);
          const label = STRENGTH_LABELS[score] ?? 'Weak';
          setHint({
            text: t('Password strength: {strength}', { strength: t(label) }),
            score,
          });
        })
        .catch((error: unknown) => {
          if (generation === generationRef.current) {
            setHint({ text: t(errorMessage(error)), score: null });
          }
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      generationRef.current += 1;
    };
  }, [choosing, password, email, pendingEmail, language]);

  return hint;
}

async function submitEmailAuth(
  params: {
    mode: AuthMode;
    email: string;
    password: string;
    proofSalt: string;
    settingPassword: boolean;
    requiresPassword: boolean;
    pendingEmail: string;
    token: string | null;
    registering: boolean;
    agreementChecked: boolean;
  },
  signal: AbortSignal,
) {
  if (params.registering && !params.agreementChecked) {
    throw Error('Agree to the Terms of use and Privacy notice to register.');
  }
  let clientHash: string | undefined;
  if (params.mode === 'login') {
    const initialized = await initEmailPassword({ email: params.email, signal });
    if (signal.aborted) {
      return 'aborted' as const;
    }
    clientHash = await deriveClientHash(params.password, initialized.salt);
  } else if (params.mode !== 'complete' || params.requiresPassword) {
    clientHash = await deriveSubmissionHash(params);
  }
  if (signal.aborted) {
    return 'aborted' as const;
  }
  return submitEmailFlow({
    endpoint: authEndpoint(params.mode),
    email: params.email,
    clientHash,
    language: getLanguage(),
    token: params.token,
    signal,
  });
}

function useEmailAuthCore(
  signedOut: boolean,
  authSessionKey: number,
  authBootstrap: AuthBootstrap | null,
  cancelRequests: () => void,
) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [purpose, setPurpose] = useState('register');
  const [proofSalt, setProofSalt] = useState('');
  const [settingPassword, setSettingPassword] = useState(true);
  const [requiresPassword, setRequiresPassword] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [targetEmail, setTargetEmail] = useState('');
  const [pendingReset, setPendingReset] = useState(false);
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [feedback, setFeedback] = useState<AuthFeedback | null>(null);
  const appliedSessionKeyRef = useRef(-1);

  useLayoutEffect(() => {
    if (!signedOut) {
      appliedSessionKeyRef.current = -1;
      cancelRequests();
      setEmail('');
      setPassword('');
      setPendingEmail('');
      setTargetEmail('');
      setPendingReset(false);
      setAgreementChecked(false);
      setFeedback(null);
      setToken(null);
      setMode('login');
      setProofSalt('');
      setSettingPassword(true);
      setRequiresPassword(true);
      return;
    }
    if (!authBootstrap || appliedSessionKeyRef.current === authSessionKey) {
      return;
    }
    appliedSessionKeyRef.current = authSessionKey;
    cancelRequests();
    setMode(authBootstrap.mode);
    setPurpose(authBootstrap.purpose);
    setProofSalt(authBootstrap.proofSalt);
    setSettingPassword(authBootstrap.settingPassword);
    setRequiresPassword(authBootstrap.requiresPassword);
    setToken(authBootstrap.token);
    setEmail('');
    setPassword('');
    setPendingEmail('');
    setTargetEmail(
      authBootstrap.mode === 'complete'
        ? (getInspectedChallengeEmail(authBootstrap.token) ?? '')
        : '',
    );
    setPendingReset(false);
    setAgreementChecked(false);
    setFeedback(
      authBootstrap.inspectError ? { key: authBootstrap.inspectError, tone: 'error' } : null,
    );
  }, [signedOut, authSessionKey, authBootstrap, cancelRequests]);

  return {
    mode,
    setMode,
    purpose,
    proofSalt,
    settingPassword,
    requiresPassword,
    token,
    setToken,
    email,
    setEmail,
    password,
    setPassword,
    pendingEmail,
    setPendingEmail,
    targetEmail,
    setTargetEmail,
    pendingReset,
    setPendingReset,
    agreementChecked,
    setAgreementChecked,
    feedback,
    setFeedback,
  };
}

interface EmailRequestRunner {
  requestRef: { current: EmailRequestState };
  setSubmitting: (value: boolean) => void;
  setResending: (value: boolean) => void;
}

type EmailCoreState = ReturnType<typeof useEmailAuthCore>;

function setRequestBusy(
  runner: EmailRequestRunner,
  kind: 'submitting' | 'resending',
  value: boolean,
) {
  if (kind === 'submitting') {
    runner.setSubmitting(value);
  } else {
    runner.setResending(value);
  }
}

function beginEmailRequest(
  runner: EmailRequestRunner,
  kind: 'submitting' | 'resending',
): { generation: number; controller: AbortController } | null {
  const req = runner.requestRef.current;
  if (req[kind]) {
    return null;
  }
  req.controller?.abort();
  const generation = ++req.generation;
  const controller = new AbortController();
  req.controller = controller;
  const other = kind === 'submitting' ? 'resending' : 'submitting';
  if (req[other]) {
    req[other] = false;
    setRequestBusy(runner, other, false);
  }
  req[kind] = true;
  setRequestBusy(runner, kind, true);
  return { generation, controller };
}

function finishEmailRequest(
  runner: EmailRequestRunner,
  generation: number,
  controller: AbortController,
  kind: 'submitting' | 'resending',
) {
  const req = runner.requestRef.current;
  if (generation !== req.generation) {
    return;
  }
  req[kind] = false;
  if (req.controller === controller) {
    req.controller = null;
  }
  setRequestBusy(runner, kind, false);
}

async function runEmailSubmit(
  runner: EmailRequestRunner,
  state: EmailCoreState,
  registering: boolean,
  onApproved: () => void,
) {
  const req = runner.requestRef.current;
  const started = beginEmailRequest(runner, 'submitting');
  if (!started) {
    return;
  }
  const { generation, controller } = started;
  try {
    const outcome = await submitEmailAuth({ ...state, registering }, controller.signal);
    if (generation !== req.generation || controller.signal.aborted || outcome === 'aborted') {
      return;
    }
    if (outcome === 'verification_required') {
      state.setPendingEmail(state.email);
      state.setPendingReset(false);
      state.setMode('waiting');
      state.setFeedback({ key: 'Verify your email before continuing.', tone: 'error' });
      return;
    }
    state.setPassword('');
    if (outcome === 'approved') {
      clearEmailHash();
      clearInspectedChallengeEmail();
      onApproved();
      return;
    }
    state.setPendingEmail(state.email);
    state.setPendingReset(state.mode === 'forgot');
    state.setMode('waiting');
    state.setFeedback({
      key: 'If this address can receive an account email, a link is on its way.',
      tone: 'neutral',
    });
  } catch (error) {
    if (generation === req.generation && !controller.signal.aborted && !isAbortError(error)) {
      state.setFeedback({ key: errorMessage(error), tone: 'error' });
    }
  } finally {
    finishEmailRequest(runner, generation, controller, 'submitting');
  }
}

async function runEmailResend(runner: EmailRequestRunner, state: EmailCoreState) {
  const req = runner.requestRef.current;
  const started = beginEmailRequest(runner, 'resending');
  if (!started) {
    return;
  }
  const { generation, controller } = started;
  try {
    await resendEmailAuth({
      endpoint: state.pendingReset ? 'forgot-password' : 'resend',
      email: state.pendingEmail,
      language: getLanguage(),
      signal: controller.signal,
    });
    if (generation !== req.generation || controller.signal.aborted) {
      return;
    }
    state.setFeedback({
      key: 'If this address can receive an account email, a link is on its way.',
      tone: 'neutral',
    });
  } catch (error) {
    if (generation === req.generation && !controller.signal.aborted && !isAbortError(error)) {
      state.setFeedback({ key: errorMessage(error), tone: 'error' });
    }
  } finally {
    finishEmailRequest(runner, generation, controller, 'resending');
  }
}

export function useEmailAuth(
  signedOut: boolean,
  authSessionKey: number,
  authBootstrap: AuthBootstrap | null,
  onApproved: () => void,
  onClearEmailToken: () => void,
) {
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const requestRef = useRef<EmailRequestState>({
    generation: 0,
    controller: null,
    submitting: false,
    resending: false,
  });

  const cancelRequests = useCallback(() => {
    const req = requestRef.current;
    req.generation += 1;
    req.controller?.abort();
    req.controller = null;
    req.submitting = false;
    req.resending = false;
    setSubmitting(false);
    setResending(false);
  }, []);

  useEffect(() => () => cancelRequests(), [cancelRequests]);

  const state = useEmailAuthCore(signedOut, authSessionKey, authBootstrap, cancelRequests);
  const { setMode, setToken, setTargetEmail, setFeedback } = state;
  const registering =
    state.mode === 'register' || (state.mode === 'complete' && state.purpose === 'register');

  const switchMode = useCallback(
    (nextMode: AuthMode) => {
      cancelRequests();
      if (nextMode !== 'complete') {
        clearEmailHash();
        clearInspectedChallengeEmail();
        onClearEmailToken();
        setToken(null);
        setTargetEmail('');
      }
      setMode(nextMode);
      setFeedback(null);
    },
    [cancelRequests, onClearEmailToken, setFeedback, setMode, setTargetEmail, setToken],
  );

  const runner: EmailRequestRunner = { requestRef, setSubmitting, setResending };

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    return runEmailSubmit(runner, state, registering, onApproved);
  };

  const handleResend = () => runEmailResend(runner, state);

  return { ...state, submitting, resending, registering, switchMode, handleSubmit, handleResend };
}
