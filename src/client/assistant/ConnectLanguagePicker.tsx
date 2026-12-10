import { useEffect, useRef } from 'preact/hooks';
import { getLanguage, languages, setLanguage, t } from '../i18n/register.js';
import { connectLanguagePicker } from './ConnectLanguagePicker.styles.js';

function LanguageGlobe() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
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
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function clearLangQuery() {
  const url = new URL(location.href);
  if (!url.searchParams.has('lang')) {
    return;
  }
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
}

export interface ConnectLanguagePickerProps {
  onSelectLanguage?: ((code: string) => void | Promise<void>) | undefined;
  saving?: boolean | undefined;
}

export function ConnectLanguagePicker({
  onSelectLanguage,
  saving = false,
}: ConnectLanguagePickerProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  const current = getLanguage();
  const currentName = languages[current]?.[0] ?? 'English';

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) {
        menu.current?.removeAttribute('open');
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menu.current?.open) {
        menu.current.removeAttribute('open');
        menu.current.querySelector('summary')?.focus();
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
      class={connectLanguagePicker}
      data-connect-language-picker="true"
      onFocusOut={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          event.currentTarget.removeAttribute('open');
        }
      }}
    >
      <summary aria-label={t('Language: {language}', { language: currentName })}>
        <LanguageGlobe />
        <span lang={current}>{currentName}</span>
        <LanguageChevron />
      </summary>
      <div role="radiogroup" aria-label={t('Language')}>
        {Object.entries(languages).map(([code, [name]]) => (
          <button
            type="button"
            role="radio"
            key={code}
            lang={code}
            aria-checked={current === code ? 'true' : 'false'}
            disabled={saving}
            onClick={() => {
              clearLangQuery();
              if (onSelectLanguage) {
                void onSelectLanguage(code);
              } else {
                setLanguage(code);
              }
              menu.current?.removeAttribute('open');
              menu.current?.querySelector('summary')?.focus();
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </details>
  );
}
