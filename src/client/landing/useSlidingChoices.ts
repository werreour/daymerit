import { useLayoutEffect } from 'preact/hooks';

// Keep the selection pill aligned after a translation, font load, or resize.
export function useSlidingChoices() {
  useLayoutEffect(() => {
    if (!window.ResizeObserver) {
      return;
    }
    const root = document.querySelector('main');
    if (!root) {
      return;
    }
    function align(group: HTMLElement) {
      const current = group.querySelector<HTMLElement>('[aria-pressed=true]');
      if (!current?.offsetWidth) {
        return;
      }
      group.style.setProperty('--choice-x', `${current.offsetLeft}px`);
      group.style.setProperty('--choice-width', `${current.offsetWidth}px`);
      group.classList.add('sliding');
    }
    const resize = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const group = target.closest<HTMLElement>('.choice:not(.era-pick)');
        if (group) {
          align(group);
        }
      }
    });
    const selection = new MutationObserver((records) => {
      for (const { target } of records) {
        if (target instanceof HTMLElement) {
          const group = target.closest<HTMLElement>('.choice:not(.era-pick)');
          if (group) {
            align(group);
          }
        }
      }
    });
    root.querySelectorAll<HTMLElement>('.choice:not(.era-pick)').forEach((group) => {
      align(group);
      resize.observe(group);
      group.querySelectorAll('button').forEach((button) => resize.observe(button));
    });
    selection.observe(root, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
    return () => {
      resize.disconnect();
      selection.disconnect();
    };
  }, []);
}
