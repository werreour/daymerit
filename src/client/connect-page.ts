import './styles/theme/index.js';
import { renderAssistantGuide } from './assistant/guide.js';
import { assistantScreen } from './assistant/guide.styles.js';
import { revealApp } from './boot.js';
import { subscribeLanguage, syncDocumentLanguage, t } from './i18n/register.js';
import { setupAppInteractions } from './ui/interactions.js';

function syncConnectTitle() {
  document.title = `${t('Connect your assistant')} — Daymerit`;
}

setupAppInteractions();
syncDocumentLanguage();
syncConnectTitle();
function isSameOriginReferrer(): boolean {
  if (!document.referrer || location.origin === 'null') {
    return false;
  }
  try {
    return new URL(document.referrer).origin === location.origin;
  } catch {
    return false;
  }
}

function render() {
  const selected = new URL(location.href).searchParams.get('agent') || 'chatgpt';
  const node = document.getElementById('assistant-screen');
  if (!node) {
    return;
  }
  node.classList.add(assistantScreen);
  renderAssistantGuide(node, {
    selected,
    backLabel: 'Back',
    onBack: () => {
      if (history.length > 1 && isSameOriginReferrer()) {
        history.back();
      } else {
        location.assign('/');
      }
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
subscribeLanguage(() => {
  syncConnectTitle();
  render();
});
render();

void revealApp();
