import { campaignProgress } from '../../browser/campaign.js';
import { APP_ORIGIN } from '../../browser/site.js';
import type { BrowserStep, CampaignVisit } from '../../shared/campaign.js';

const controls: [string, BrowserStep][] = [
  ['[data-action="hero"]', 'hero'],
  ['[data-action="bottom"]', 'bottom'],
  ['.more', 'how'],
  ['[data-signup="whatsapp"]', 'whatsappClick'],
  ['.login, .compact-login', 'signIn'],
  ['#nav a', 'nav'],
  ['#faq summary', 'faq'],
  ['main button', 'demo'],
];

function watchDepth(mark: (step: BrowserStep) => void) {
  const levels = [25, 50, 75, 90] as const;
  function scroll() {
    const range = document.documentElement.scrollHeight - window.innerHeight;
    if (window.scrollY <= 0 || range <= 0) {
      return;
    }
    mark('scroll');
    const depth = (window.scrollY * 100) / range;
    for (const level of levels) {
      if (depth >= level) {
        mark(`depth${level}`);
      }
    }
    if (depth >= 90) {
      window.removeEventListener('scroll', scroll);
    }
  }
  window.addEventListener('scroll', scroll, { passive: true });
}

// Only record whether the visitor had a continuous 10 seconds in the foreground.
function watchVisibility(mark: (step: BrowserStep) => void, flush: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function change() {
    clearTimeout(timer);
    if (document.hidden) {
      flush();
      return;
    }
    timer = setTimeout(() => {
      if (!document.hidden) {
        mark('visible10');
        flush();
      }
    }, 10000);
  }
  document.addEventListener('visibilitychange', change);
  change();
}

export function trackLanding(receipt: CampaignVisit) {
  const { mark, flush } = campaignProgress(receipt);
  watchDepth(mark);
  function click(event: MouseEvent) {
    if (!(event.target instanceof Element) || (event.type === 'auxclick' && event.button !== 1)) {
      return;
    }
    const control = event.target.closest('button, a[href], summary');
    if (!control) {
      return;
    }
    mark('click');
    const action = controls.find(([selector]) => control.matches(selector));
    if (action) {
      mark(action[1]);
    }
    if (control instanceof HTMLAnchorElement) {
      if (control.origin === APP_ORIGIN) {
        mark('openApp');
      }
      flush();
    }
  }
  document.addEventListener('click', click, true);
  document.addEventListener('auxclick', click, true);
  window.addEventListener('pagehide', flush);
  watchVisibility(mark, flush);
}
