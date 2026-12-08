export function setupAppInteractions() {
  setupDocumentTransitions();
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isTrusted || event.pointerType !== 'touch') {
        return;
      }
      const control =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('button,a,summary,[role=option],[role=radio]')
          : null;
      if (!control || control.matches(':disabled')) {
        return;
      }
      try {
        if (window.Telegram?.WebApp?.HapticFeedback) {
          window.Telegram.WebApp.HapticFeedback.impactOccurred('light');
        } else {
          navigator.vibrate?.(6);
        }
      } catch {
        /* Haptic feedback is optional on unsupported devices. */
      }
    },
    { passive: true },
  );
}

// Cross-document fallback for browsers without the navigation View Transition events.
export function setupDocumentTransitions() {
  window.addEventListener('pageshow', () => document.body.classList.remove('page-leaving'));
  document.addEventListener('click', (event) => {
    const link =
      event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      link.target ||
      link.hasAttribute('download')
    ) {
      return;
    }
    const target = new URL(link.href, location.href);
    if (
      target.origin !== location.origin ||
      target.pathname === location.pathname ||
      link.hasAttribute('data-route')
    ) {
      return;
    }
    if ('onpageswap' in window || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    event.preventDefault();
    document.body.classList.add('page-leaving');
    setTimeout(() => location.assign(target.href), 130);
  });
}
