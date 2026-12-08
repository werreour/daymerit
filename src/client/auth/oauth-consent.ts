import { z } from 'zod';
import { t } from '../i18n/register.js';
import type { Profile } from '../api.js';
import { element, message } from '../ui/dom.js';
let shown = false;
export async function showOAuthConsent(profile: Profile) {
  if (shown) return;
  const raw = new URL(location.href).searchParams.get('oauth');
  if (!raw) return;
  const dialog = element('oauth-dialog');
  try {
    const input = z.record(z.string(), z.string()).parse(JSON.parse(raw)),
      query = new URLSearchParams(input);
    const response = await fetch('/api/oauth/consent?' + query.toString());
    if (!response.ok) throw Error('Could not connect to the server.');
    const info = z
      .object({ name: z.string(), returnHost: z.string(), scope: z.string() })
      .parse(await response.json());
    element('oauth-app-name').textContent = info.name;
    element('oauth-account').textContent = profile.email || t('Telegram account');
    element('oauth-return-host').textContent = t('Return to') + ' ' + info.returnHost;
    const permissions = element('oauth-permissions');
    permissions.replaceChildren();
    for (const key of info.scope.split(' ')) {
      const li = document.createElement('li');
      li.textContent = t(
        key === 'calendar:write'
          ? 'Create, edit and delete your events and scoring rules'
          : 'Read your calendar and scoring guide',
      );
      permissions.append(li);
    }
    async function decide(decision: string) {
      const buttons = dialog.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      try {
        const result = await fetch('/api/oauth/consent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...input, decision }),
        });
        if (!result.ok) throw Error('Could not connect to the server.');
        const data = z.object({ redirect: z.string().url() }).parse(await result.json());
        location.assign(data.redirect);
      } catch (error) {
        const node = element('oauth-error');
        node.hidden = false;
        node.textContent = t(message(error));
      } finally {
        buttons.forEach((b) => (b.disabled = false));
      }
    }
    element('oauth-deny').onclick = () => {
      void decide('deny');
    };
    element('oauth-approve').onclick = () => {
      void decide('approve');
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      void decide('deny');
    });
    shown = true;
    dialog.showModal();
  } catch (error) {
    const node = element('connection-message');
    node.textContent = t(message(error) || 'Could not connect to the server.');
  }
}
