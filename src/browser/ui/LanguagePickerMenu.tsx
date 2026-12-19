import { LanguageOptions, useMenuDismiss } from './LanguageOptions.js';
import { useCallback, useRef } from 'preact/hooks';
import { languages } from '../../shared/i18n/languages.js';
import { LanguageDisclosure, languageListMotion } from './LanguagePickerMenu.styles.js';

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
  const trigger = useRef<HTMLElement>(null);
  const dismiss = useCallback(() => menu.current?.removeAttribute('open'), []);
  useMenuDismiss(true, menu, trigger, dismiss);
  return (
    <LanguageDisclosure
      ref={menu}
      class={className}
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
      <summary ref={trigger} aria-label={triggerLabel}>
        <LanguageGlobe size={connect ? 16 : 17} />
        <span lang={current}>{languages[current]?.[0]}</span>
        <LanguageChevron />
      </summary>
      <div class={languageListMotion} role="radiogroup" aria-label={label}>
        <LanguageOptions
          current={current}
          saving={saving}
          onSelect={(code) => {
            void onSelect(code);
            dismiss();
            trigger.current?.focus();
          }}
        />
      </div>
    </LanguageDisclosure>
  );
}
