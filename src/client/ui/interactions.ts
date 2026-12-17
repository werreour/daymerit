const TOUCH_CLICK_WINDOW_MS = 1500;

export function isTouchInputMode(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.input === 'touch';
}

export function blurTouchControl(target: Element | null) {
  if (!isTouchInputMode() || !(target instanceof HTMLElement)) {
    return;
  }
  if (target.matches('input,textarea,select,[contenteditable],[aria-haspopup],[aria-expanded]')) {
    return;
  }
  target.blur();
}

const NAV_KEYS = new Set([
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

function isKeyboardNavigationEvent(event: KeyboardEvent): boolean {
  if (NAV_KEYS.has(event.key)) {
    return true;
  }
  const target = event.target;
  if (target instanceof HTMLElement && target.matches('input,textarea,select,[contenteditable]')) {
    return false;
  }
  return !event.isComposing;
}

function isTouchClick(event: MouseEvent, lastTouchAt: number): boolean {
  if (event.detail === 0) {
    return false;
  }
  if ('pointerType' in event && event.pointerType === 'touch') {
    return true;
  }
  // WebKit can label the click after a touch as a mouse click. A real mouse
  // press clears lastTouchAt on pointerdown.
  return lastTouchAt > 0 && performance.now() - lastTouchAt <= TOUCH_CLICK_WINDOW_MS;
}

function triggerTouchHaptic() {
  try {
    if (window.Telegram?.WebApp?.HapticFeedback) {
      window.Telegram.WebApp.HapticFeedback.impactOccurred('light');
    } else {
      navigator.vibrate?.(12);
    }
  } catch {
    /* Haptic feedback is optional on unsupported devices. */
  }
}

function setInputMode(mode: 'touch' | 'pointer' | 'keyboard') {
  if (document.documentElement.dataset.input !== mode) {
    document.documentElement.dataset.input = mode;
  }
}

export function setupAppInteractions() {
  setupDocumentTransitions();
  let lastTouchAt = 0;

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isTrusted) {
        return;
      }
      const isTouch = event.pointerType === 'touch';
      setInputMode(isTouch ? 'touch' : 'pointer');
      lastTouchAt = isTouch ? performance.now() : 0;
    },
    { passive: true, capture: true },
  );

  document.addEventListener(
    'pointercancel',
    () => {
      lastTouchAt = 0;
    },
    { passive: true },
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.isTrusted && isKeyboardNavigationEvent(event)) {
        setInputMode('keyboard');
      }
      lastTouchAt = 0;
    },
    { passive: true },
  );

  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted) {
        return;
      }
      const fromTouch = isTouchClick(event, lastTouchAt);
      lastTouchAt = 0;
      if (!fromTouch) {
        return;
      }
      const control =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(
              'button,a,summary,[role=option],[role=radio],input[type=radio],input[type=checkbox]',
            )
          : null;
      if (!control || control.matches(':disabled,[aria-disabled=true]')) {
        return;
      }
      triggerTouchHaptic();
      // Let the control record its focus before a dialog or link replaces it.
      setTimeout(() => {
        if (document.activeElement === control) {
          blurTouchControl(control);
        }
      }, 0);
    },
    // A tour or sheet action can remove the tapped control before bubbling.
    { passive: true, capture: true },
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
