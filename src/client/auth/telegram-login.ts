import { z } from 'zod';
import { setupEmailAuth } from './email-flow.js';
import { getLanguage, t } from '../i18n/register.js';
import { element } from '../ui/dom.js';
export function createTelegramLogin(onApproved: () => void) {
  const get = element;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let starting = false;
  let expiresAt = 0;
  let delay = 2500;
  let polling = false;

  function stop() {
    active = false;
    clearTimeout(timer);
    get('email-auth-form').hidden = true;
    get('telegram-login').hidden = true;
  }

  async function poll() {
    if (!active || polling) return;
    clearTimeout(timer);
    if (Date.now() >= expiresAt) {
      stop();
      get('connection-message').textContent = t('This sign-in request has expired.');
      get('retry-connection').hidden = false;
      return;
    }
    if (document.visibilityState === 'hidden') return;
    polling = true;
    try {
      const response = await fetch('/api/auth/status', {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Status unavailable');
      const result = z
        .object({
          status: z.string(),
          expiresAt: z.number().nullable().optional(),
          botUrl: z.string().optional(),
          error: z.string().optional(),
        })
        .parse(await response.json());
      delay = 2500;
      if (result.status === 'approved') {
        stop();
        onApproved();
        return;
      }
      if (['denied', 'expired'].includes(result.status)) {
        stop();
        get('connection-message').textContent =
          result.status === 'denied'
            ? t('Sign-in was declined in Telegram.')
            : t('This sign-in request has expired.');
        get('retry-connection').hidden = false;
        return;
      }
    } catch {
      delay = Math.min(delay * 2, 15000);
      get('connection-message').textContent = t('Waiting for approval. Reconnecting…');
    } finally {
      polling = false;
    }
    if (active) timer = setTimeout(poll, Math.min(delay, Math.max(1, expiresAt - Date.now())));
  }

  async function telegramStart() {
    if (active || starting) return;
    if (!get('registration-agreement-row').hidden && !get('registration-agreement').checked) {
      get('registration-agreement').reportValidity();
      return;
    }
    const restoreFocus = document.activeElement === get('telegram-start');
    // Reserve the browsing context inside the click, before the asynchronous cookie request.
    // Opening it after fetch would be blocked as an unsolicited popup on mobile browsers.
    let telegramWindow: Window | null = null;
    try {
      telegramWindow = window.open('about:blank', '_blank');
      if (telegramWindow) telegramWindow.opener = null;
    } catch {
      // Restricted browsers can still follow the visible Telegram link after preparation.
    }
    starting = true;
    get('telegram-start').disabled = true;
    get('telegram-start').setAttribute('aria-busy', 'true');
    get('retry-connection').hidden = true;
    get('connection-message').textContent = t('Approve sign-in in Telegram');
    try {
      const response = await fetch('/api/auth/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: getLanguage(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          platform: navigator.userAgentData?.platform || navigator.platform,
          screen: screen.width + ' × ' + screen.height + ' · ' + devicePixelRatio + 'x',
        }),
      });
      const result = z
        .object({
          status: z.string(),
          expiresAt: z.number().nullable().optional(),
          botUrl: z.string().optional(),
          error: z.string().optional(),
        })
        .parse(await response.json());
      if (!response.ok)
        throw new Error(result.error || 'Could not prepare sign-in. Please try again.');
      if (result.status === 'approved') {
        telegramWindow?.close();
        setTimeout(onApproved, 0);
        return;
      }
      const botUrl = new URL(result.botUrl || '');
      if (botUrl.protocol !== 'https:' || botUrl.hostname !== 't.me')
        throw new Error('Invalid Telegram sign-in link');
      get('telegram-login').href = botUrl.href;
      get('telegram-start').hidden = true;
      get('telegram-login').dataset.i18n = 'Open Telegram';
      get('telegram-login').textContent = t('Open Telegram');
      get('telegram-login').hidden = false;
      get('telegram-login').classList.add('is-waiting');
      if (restoreFocus) get('telegram-login').focus({ preventScroll: true });
      get('connection-message').textContent = t(
        'Open the bot and approve this browser. Your calendar will open here automatically.',
      );
      expiresAt = result.expiresAt || 0;
      delay = 2500;
      active = true;
      timer = setTimeout(poll, 1500);
      try {
        if (telegramWindow && !telegramWindow.closed) telegramWindow.location.replace(botUrl.href);
      } catch {
        // The valid browser request and visible reopen link remain usable if app handoff is blocked.
      }
    } catch {
      telegramWindow?.close();
      get('connection-message').textContent = t('Could not prepare sign-in. Please try again.');
    } finally {
      starting = false;
      get('telegram-start').disabled = false;
      get('telegram-start').removeAttribute('aria-busy');
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') clearTimeout(timer);
    else if (active) void poll();
  });
  const emailFlow = setupEmailAuth(onApproved);
  async function start() {
    stop();
    get('telegram-login').classList.remove('is-waiting');
    get('email-auth-form').hidden = false;
    get('connection-message').textContent = '';
    get('retry-connection').hidden = true;
    await emailFlow.start();
    try {
      const options: unknown = await (await fetch('/api/auth/options')).json();
      const telegram =
        !!options && typeof options === 'object' && 'telegram' in options && !!options.telegram;
      get('telegram-start').hidden = !telegram;
      get('auth-divider').hidden = !telegram;
    } catch {
      /* Keep email login available if Telegram options cannot be loaded. */
    }
  }
  get('telegram-start').addEventListener('click', () => {
    void telegramStart();
  });
  return { start, stop };
}
