import { useLayoutEffect } from 'preact/hooks';
import { languages } from '../../shared/i18n/languages.js';

function focusOptionAt(container: HTMLElement | null, index: number): void {
  if (!container) {
    return;
  }
  const buttons = container.querySelectorAll<HTMLButtonElement>('button[role="radio"]');
  const target = buttons[index];
  target?.focus();
}

function nextOptionIndex(key: string, current: number, count: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') {
    return (current + 1) % count;
  }
  if (key === 'ArrowLeft' || key === 'ArrowUp') {
    return (current - 1 + count) % count;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  return null;
}

export function useMenuDismiss(
  open: boolean,
  containerRef: { current: HTMLElement | null },
  triggerRef: { current: HTMLElement | null },
  onClose: () => void,
): void {
  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        onClose();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        (!(containerRef.current instanceof HTMLDetailsElement) || containerRef.current.open) &&
        !event.isComposing &&
        !event.defaultPrevented &&
        !containerRef.current?.closest('[inert]')
      ) {
        event.preventDefault();
        onClose();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open, containerRef, triggerRef, onClose]);
}

export function LanguageOptions({
  current,
  saving,
  onSelect,
}: {
  current: string;
  saving: boolean;
  onSelect: (code: string) => void | Promise<void>;
}) {
  const entries = Object.entries(languages);
  const handleKeyDown = (event: KeyboardEvent, index: number, container: HTMLElement | null) => {
    const next = nextOptionIndex(event.key, index, entries.length);
    if (next === null) {
      return;
    }
    event.preventDefault();
    focusOptionAt(container, next);
  };

  return (
    <>
      {entries.map(([code, [name]], index) => (
        <button
          key={code}
          type="button"
          role="radio"
          lang={code}
          tabIndex={code === current ? 0 : -1}
          aria-checked={code === current ? 'true' : 'false'}
          disabled={saving}
          onClick={() => void onSelect(code)}
          onKeyDown={(event) => handleKeyDown(event, index, event.currentTarget.parentElement)}
        >
          {name}
        </button>
      ))}
    </>
  );
}
