import { cx } from '@linaria/core';
import { useEffect, useRef } from 'preact/hooks';
import { languages } from '../../shared/i18n/languages.js';
import { languageDisclosure, languageListMotion } from './LanguagePickerMenu.styles.js';

function LanguageGlobe({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z" />
    </svg>
  );
}

function LanguageChevron() {
  return (
    <svg
      class="language-chevron"
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

interface LanguageMenuProps {
  current: string;
  onSelect: (code: string) => void | Promise<void>;
  saving?: boolean;
  label: string;
  triggerLabel: string;
  className: string;
  connect?: boolean;
}
export function LanguagePickerMenu({
  current,
  onSelect,
  saving = false,
  label,
  triggerLabel,
  className,
  connect = false,
}: LanguageMenuProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    menu.current?.removeAttribute('open');
    menu.current?.querySelector('summary')?.focus();
  };
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) {
        menu.current?.removeAttribute('open');
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        menu.current?.open &&
        !menu.current.closest('[inert]')
      ) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
  return (
    <details
      ref={menu}
      class={cx(className, languageDisclosure)}
      data-connect-language-picker={connect ? 'true' : undefined}
      onFocusOut={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          event.currentTarget.removeAttribute('open');
        }
      }}
    >
      <summary aria-label={triggerLabel}>
        <LanguageGlobe size={connect ? 16 : 17} />
        <span lang={current}>{languages[current]?.[0]}</span>
        <LanguageChevron />
      </summary>
      <div class={languageListMotion} role="radiogroup" aria-label={label}>
        {Object.entries(languages).map(([code, [name]]) => (
          <button
            type="button"
            role="radio"
            key={code}
            lang={code}
            aria-checked={current === code ? 'true' : 'false'}
            disabled={saving}
            onClick={() => {
              void onSelect(code);
              close();
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </details>
  );
}
