import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { signal } from '@preact/signals';

export class TransientUi {
  readonly compact = signal<boolean>(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_MEDIA).matches
      : false,
  );
  readonly monthPickerOpen = signal(false);
  readonly settingsOpen = signal(false);

  reset() {
    this.monthPickerOpen.value = false;
    this.settingsOpen.value = false;
  }

  observeViewport() {
    const query = window.matchMedia(MOBILE_MEDIA);
    const onMediaChange = () => {
      this.compact.value = query.matches;
    };
    query.addEventListener('change', onMediaChange);
    return () => query.removeEventListener('change', onMediaChange);
  }
}
