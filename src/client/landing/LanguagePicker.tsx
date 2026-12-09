import { useEffect, useRef } from 'preact/hooks';
import { languages } from '../../shared/i18n/languages.js';
import { languagePicker } from './LandingPage.styles.js';
import { currentLanguage, setLandingLanguage, text } from './copy.js';

function LanguageGlobe() {
  return (
    <svg
      width="17"
      height="17"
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

export function LanguagePicker() {
  const menu = useRef<HTMLDetailsElement>(null);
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
      class={languagePicker}
      onFocusOut={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          event.currentTarget.removeAttribute('open');
        }
      }}
    >
      <summary
        aria-label={text('Language: {language}', {
          language: languages[currentLanguage.value]?.[0] ?? '',
        })}
      >
        <LanguageGlobe />
        <span lang={currentLanguage.value}>{languages[currentLanguage.value]?.[0]}</span>
        <LanguageChevron />
      </summary>
      <div role="group" aria-label={text('Language')}>
        {Object.entries(languages).map(([code, [name]]) => (
          <button
            type="button"
            key={code}
            lang={code}
            aria-pressed={currentLanguage.value === code}
            onClick={() => {
              setLandingLanguage(code);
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
