import { renderAssistantGuide } from './assistant/guide.js';
import { revealApp } from './boot.js';
import { t, translateStatic } from './i18n/register.js';
import { setupAppInteractions } from './ui/interactions.js';
import { element } from './ui/dom.js';
setupAppInteractions();
translateStatic();
document.title = t('Connect your assistant') + ' — Daymerit';
function render() {
  const selected = new URL(location.href).searchParams.get('agent') || 'chatgpt';
  const node = element('assistant-screen');
  renderAssistantGuide(node, {
    selected,
    backLabel: 'Back',
    onBack: () => {
      if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back();
      else location.assign('/');
    },
    onSelect: (key) => {
      const url = new URL(location.href);
      url.searchParams.set('agent', key);
      history.replaceState({ ...history.state, ritmGuide: true }, '', url);
      render();
    },
  });
}
window.addEventListener('popstate', render);
render();

void revealApp();
