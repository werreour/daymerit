import './account-i18n.js';
import { renderAssistantGuide } from './assistant-guide.js';
import { revealApp } from './boot.js';
import './guide-i18n.js';
import { t, translateStatic } from './i18n.js';
import { setupAppInteractions } from './interactions.js';
import { element } from './ui.js';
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
