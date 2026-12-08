import { SOURCE_URL } from './server/config.js';
import { z } from 'zod';
import { api, profileSchema } from './client.js';
import { getLanguage, languages, setLanguage, t } from './i18n.js';
import type { Profile } from './server/types.js';
import { element, message } from './ui.js';
import './export-i18n.js';
import './legal-i18n.js';
import { downloadMarkdownExport } from './data-export.js';
export function setupSettings() {
  element('source-link').href = SOURCE_URL;
  const get = element,
    dialog = get('settings-dialog');
  let closePromise: Promise<void> | null = null;
  let profile: Profile | null = null,
    languageSaving = false,
    linkTimer: ReturnType<typeof setTimeout> | undefined,
    linkExpires = 0,
    linkChallenge = '';
  function showError(error: unknown) {
    get('settings-error').hidden = false;
    get('settings-error').textContent = t(message(error));
  }
  function renderLanguages() {
    get('login-language-value').textContent = languages[getLanguage()]![0];
    get('settings-language-value').textContent = languages[getLanguage()]![0];
    get('login-language').setAttribute(
      'aria-label',
      t('Language') + ': ' + languages[getLanguage()]![0],
    );
    get('language-options').replaceChildren(
      ...Object.entries(languages).map(([code, [name]]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.role = 'radio';
        button.setAttribute('aria-checked', String(code === getLanguage()));
        button.textContent = name;
        button.lang = code;
        button.disabled = languageSaving;
        button.addEventListener('click', async () => {
          if (languageSaving) return;
          const old = getLanguage();
          languageSaving = true;
          setLanguage(code);
          try {
            if (profile) {
              await api('/api/profile', 'PATCH', { language: code });
              profile.language = code;
            }
          } catch (error) {
            setLanguage(old);
            showError(error);
          } finally {
            languageSaving = false;
            renderLanguages();
          }
        });
        return button;
      }),
    );
  }
  function renderAccount() {
    get('account-settings').hidden = !profile;
    if (!profile) return;
    get('account-email-value').textContent = profile.email
      ? profile.email + (profile.emailVerified ? ' ✓' : '')
      : t('No email linked');
    get('account-email-value').hidden = !profile.email;
    get('email-link-settings').hidden = !!profile.email;
    get('verify-account-email').hidden = !profile.email || profile.emailVerified;
    get('add-email-form').hidden = !!profile.email;
    get('telegram-account-state').textContent = t(profile.telegram ? 'Connected' : 'Not connected');
    get('link-telegram').textContent = t(profile.telegram ? 'Disconnect' : 'Connect');
    get('link-telegram').disabled = !!profile.telegram && !profile.emailVerified;
  }
  async function renderConnections() {
    const { connections } = z
      .object({ connections: z.array(z.object({ id: z.string(), name: z.string() })) })
      .parse(await api('/api/oauth/connections'));
    const list = get('connection-list');
    list.replaceChildren();
    if (!connections.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-connections';
      empty.textContent = t('No apps connected yet.');
      list.append(empty);
    }
    for (const connection of connections) {
      const row = document.createElement('li'),
        name = document.createElement('span'),
        button = document.createElement('button');
      name.textContent = connection.name;
      button.type = 'button';
      button.textContent = t('Disconnect');
      button.addEventListener('click', async () => {
        try {
          await api('/api/oauth/connections/' + connection.id, 'DELETE');
          await renderConnections();
        } catch (error) {
          showError(error);
        }
      });
      row.append(name, button);
      list.append(row);
    }
  }
  async function open() {
    get('settings-error').hidden = true;
    get('mcp-settings').hidden = !profile;
    get('settings-footer').hidden = !profile;
    get('data-settings').hidden = !profile;
    const languageSection = get('settings-language');
    if (languageSection instanceof HTMLDetailsElement) languageSection.open = !profile;
    renderAccount();
    renderLanguages();
    dialog.showModal();
    dialog.scrollTop = 0;
    if (profile)
      try {
        await renderConnections();
      } catch (error) {
        showError(error);
      }
  }
  function close() {
    if (!dialog.open) return Promise.resolve();
    if (closePromise) return closePromise;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.close();
      return Promise.resolve();
    }
    closePromise = new Promise<void>((resolve) => {
      dialog.classList.add('closing');
      const finish = () => {
        clearTimeout(fallback);
        dialog.removeEventListener('animationend', ended);
        dialog.close();
        dialog.classList.remove('closing');
        closePromise = null;
        resolve();
      };
      const ended = (event: AnimationEvent) => {
        if (event.target === dialog && event.animationName === 'dialog-disappear') finish();
      };
      dialog.addEventListener('animationend', ended);
      const fallback = setTimeout(finish, 240);
    });
    return closePromise;
  }
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    void close();
  });
  renderLanguages();
  get('settings-trigger').addEventListener('click', open);
  get('login-language').addEventListener('click', open);
  get('settings-close').addEventListener('click', close);
  get('mcp-endpoint').value = location.origin + '/mcp';
  get('connection-guide-link').addEventListener('click', async (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    await close();
    document.dispatchEvent(new CustomEvent('ritm-open-connect'));
  });
  get('copy-endpoint').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(get('mcp-endpoint').value);
      get('copy-endpoint').textContent = t('Copied');
    } catch {
      get('mcp-endpoint').select();
    }
  });
  get('download-data').addEventListener('click', async () => {
    const button = get('download-data');
    if (!(button instanceof HTMLButtonElement)) return;
    button.disabled = true;
    button.textContent = t('Preparing download…');
    get('export-status').textContent = '';
    try {
      await downloadMarkdownExport();
    } catch (error) {
      get('export-status').textContent = t(message(error));
    } finally {
      button.disabled = false;
      button.textContent = t('Download Markdown files');
    }
  });
  get('verify-account-email').addEventListener('click', async () => {
    if (!profile?.email) return;
    const button = get('verify-account-email');
    button.disabled = true;
    try {
      await api('/api/auth/resend', 'POST', { email: profile.email, language: getLanguage() });
      get('account-email-status').hidden = false;
      get('account-email-status').textContent = t('Check your email');
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  });
  get('add-email-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitter = event.submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    submitter.disabled = true;
    try {
      await api('/api/account/email', 'POST', {
        email: get('account-email').value,
        language: getLanguage(),
      });
      get('account-password').value = '';
      get('account-email-status').hidden = false;
      get('account-email-status').textContent = t('Check your email');
    } catch (error) {
      showError(error);
    } finally {
      submitter.disabled = false;
    }
  });
  async function pollLink() {
    if (!dialog.open || Date.now() > linkExpires) return;
    if (document.visibilityState === 'hidden') return;
    try {
      const result = z
        .object({ status: z.string() })
        .parse(
          await api('/api/account/telegram/status?challenge=' + encodeURIComponent(linkChallenge)),
        );
      if (result.status === 'approved') {
        location.reload();
        return;
      }
      if (result.status !== 'pending') {
        showError(Error('This sign-in request has expired.'));
        return;
      }
    } catch (error) {
      showError(error);
      return;
    }
    linkTimer = setTimeout(pollLink, 2500);
  }
  get('link-telegram').addEventListener('click', async () => {
    try {
      if (profile?.telegram) {
        profile = profileSchema.parse(await api('/api/account/telegram', 'DELETE'));
        renderAccount();
        return;
      }
      const result = z
        .object({ botUrl: z.string(), challenge: z.string(), expiresAt: z.number() })
        .parse(await api('/api/account/telegram', 'POST', {}));
      get('telegram-link-open').href = result.botUrl;
      get('telegram-link-open').hidden = false;
      linkChallenge = result.challenge;
      linkExpires = result.expiresAt;
      clearTimeout(linkTimer);
      linkTimer = setTimeout(pollLink, 1500);
    } catch (error) {
      showError(error);
    }
  });
  dialog.addEventListener('close', () => {
    clearTimeout(linkTimer);
    get('account-password').value = '';
  });
  document.addEventListener('visibilitychange', () => {
    clearTimeout(linkTimer);
    if (document.visibilityState === 'visible' && linkChallenge) void pollLink();
  });
  get('sign-out').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', 'POST', {});
      location.reload();
    } catch (error) {
      showError(error);
    }
  });
  document.addEventListener('ritm-language', () => {
    renderLanguages();
    renderAccount();
    if (dialog.open && profile) renderConnections().catch(showError);
  });
  if (
    location.hostname === '127.0.0.1' &&
    new URL(location.href).searchParams.get('qa') === 'settings'
  )
    setTimeout(open, 100);
  return {
    open,
    close,
    setProfile(value: Profile) {
      profile = value;
      if (dialog.open) {
        get('mcp-settings').hidden = !profile;
        renderAccount();
        if (profile) renderConnections().catch(showError);
      }
    },
  };
}
