import { deriveClientHash } from './password-kdf.js';
import './email-i18n.js';
import { getLanguage, setLanguage, t } from './i18n.js';
import { element as get, message } from './ui.js';
type Mode = 'login' | 'register' | 'forgot' | 'complete' | 'waiting';
export function setupEmailAuth(onApproved: () => void) {
  let mode: Mode = 'login',
    purpose = 'register',
    pendingEmail = '',
    pendingReset = false,
    proofSalt = '',
    settingPassword = true;
  let token = new URLSearchParams(location.hash.slice(1)).get('email');
  const button = get('email-auth-submit');
  async function api(path: string, data: unknown): Promise<Record<string, unknown>> {
    const response = await fetch('/api/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
    });
    const result: unknown = await response.json();
    const dataObject =
      result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
    if (dataObject.status === 'verification_required') {
      mode = 'waiting';
      pendingEmail = get('auth-email').value;
      render();
      throw Error('Verify your email before continuing.');
    }
    if (!response.ok)
      throw Error(
        typeof dataObject.error === 'string'
          ? dataObject.error
          : 'Could not connect to the server.',
      );
    return dataObject;
  }
  function copy(id: string, key: string) {
    const node = get(id);
    node.dataset.i18n = key;
    node.textContent = t(key);
  }
  function render() {
    get('email-auth-form').hidden = mode === 'waiting';
    get('auth-email').hidden = mode === 'complete';
    get('auth-email').required = mode !== 'complete';
    const emailLabel = document.querySelector<HTMLLabelElement>('label[for="auth-email"]');
    if (emailLabel) emailLabel.hidden = mode === 'complete';
    get('auth-password').hidden = !['login', 'complete'].includes(mode);
    get('auth-password').required = ['login', 'complete'].includes(mode);
    get('auth-password-label').hidden = get('auth-password').hidden;
    get('auth-password').autocomplete =
      mode === 'complete' && settingPassword ? 'new-password' : 'current-password';
    get('password-help').hidden = mode !== 'complete' || !settingPassword;
    get('auth-forgot').hidden = mode !== 'login';
    get('auth-resend').hidden = mode !== 'waiting';
    copy(
      'auth-heading',
      mode === 'waiting'
        ? 'Check your email'
        : mode === 'forgot'
          ? 'Reset your password'
          : mode === 'register'
            ? 'Create your account'
            : mode === 'complete'
              ? purpose === 'reset'
                ? 'Reset your password'
                : purpose === 'verify'
                  ? 'Verify your email'
                  : 'Choose your password'
              : 'Welcome back',
    );
    copy(
      'email-auth-submit',
      mode === 'register'
        ? 'Send verification email'
        : mode === 'forgot'
          ? 'Send reset email'
          : mode === 'complete'
            ? purpose === 'verify'
              ? 'Verify your email'
              : 'Save password'
            : 'Sign in',
    );
    copy('auth-mode', mode === 'login' ? 'Create an account' : 'Back to sign in');
  }
  get('auth-mode').addEventListener('click', () => {
    mode = mode === 'login' ? 'register' : 'login';
    get('connection-message').textContent = '';
    render();
  });
  get('auth-forgot').addEventListener('click', () => {
    mode = 'forgot';
    get('connection-message').textContent = '';
    render();
  });
  get('auth-resend').addEventListener('click', () => {
    void submitResend();
  });
  async function submitResend() {
    get('auth-resend').disabled = true;
    try {
      await api(pendingReset ? 'forgot-password' : 'resend', {
        email: pendingEmail,
        language: getLanguage(),
      });
      get('connection-message').textContent = t(
        'If this address can receive an account email, a link is on its way.',
      );
    } catch (error) {
      get('connection-message').textContent = t(message(error));
    } finally {
      get('auth-resend').disabled = false;
    }
  }
  get('email-auth-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  async function submit() {
    button.disabled = true;
    try {
      const current = mode;
      let clientHash: string | undefined;
      if (current === 'login' || current === 'complete') {
        const salt =
          current === 'login'
            ? (await api('password-init', { email: get('auth-email').value })).salt
            : proofSalt;
        const password = get('auth-password').value;
        if (typeof salt !== 'string') throw Error('Could not connect to the server.');
        if (
          current === 'complete' &&
          settingPassword &&
          (password.length < 12 || password.length > 256)
        )
          throw Error('Use a password with 12–256 characters.');
        clientHash = await deriveClientHash(password, salt);
      }
      const result = await api(
        current === 'complete'
          ? 'email/complete'
          : current === 'forgot'
            ? 'forgot-password'
            : current === 'register'
              ? 'register'
              : 'login',
        {
          email: get('auth-email').value,
          clientHash,
          language: getLanguage(),
          token,
        },
      );
      get('auth-password').value = '';
      if (result.status === 'approved') {
        if (token) history.replaceState(null, '', location.pathname + location.search);
        onApproved();
        return;
      }
      pendingEmail = get('auth-email').value;
      pendingReset = current === 'forgot';
      mode = 'waiting';
      render();
      get('connection-message').textContent = t(
        'If this address can receive an account email, a link is on its way.',
      );
    } catch (error) {
      get('connection-message').textContent = t(message(error));
    } finally {
      button.disabled = false;
    }
  }
  return {
    async start() {
      token = new URLSearchParams(location.hash.slice(1)).get('email');
      if (token) {
        try {
          const info = await api('email/inspect', { token });
          proofSalt = typeof info.salt === 'string' ? info.salt : '';
          settingPassword = info.settingPassword !== false;
          purpose = typeof info.purpose === 'string' ? info.purpose : 'register';
          if (typeof info.language === 'string') setLanguage(info.language);
          mode = 'complete';
        } catch (error) {
          get('connection-message').textContent = t(message(error));
          mode = 'login';
        }
      }
      render();
    },
  };
}
