import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from '../api/transport.js';
import { languages, t } from '../i18n/register.js';
import { useLanguagePersistence } from '../i18n/useLanguagePersistence.js';
import { sessionStore } from '../stores/index.js';
import { icon, iconButton } from '../ui/controls.styles.js';
import { languageListMotion } from '../ui/LanguagePickerMenu.styles.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import * as styles from './LanguageMenu.styles.js';

const SAVE_ERROR = 'Could not save your changes. Please try again.';

function clearLangQuery(): void {
  const url = new URL(location.href);
  if (!url.searchParams.has('lang')) {
    return;
  }
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
}

function focusOptionAt(container: HTMLDivElement | null, index: number): void {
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

function useMenuDismiss(
  open: boolean,
  containerRef: { current: HTMLDivElement | null },
  triggerRef: { current: HTMLButtonElement | null },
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

function LanguageErrorBanner({
  errorKey,
  onDismiss,
}: {
  errorKey: string | null;
  onDismiss: () => void;
}) {
  return (
    <div id="calendar-language-error" class={styles.errorBanner} role="alert" hidden={!errorKey}>
      <p class={styles.errorText}>{errorKey ? t(errorKey) : ''}</p>
      <button type="button" class={styles.errorDismiss} aria-label={t('Close')} onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

function LanguageOptionsList({
  optionsRef,
  language,
  saving,
  onSelect,
}: {
  optionsRef: { current: HTMLDivElement | null };
  language: string;
  saving: boolean;
  onSelect: (code: string) => void;
}) {
  const entries = Object.entries(languages);
  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const next = nextOptionIndex(event.key, index, entries.length);
    if (next === null) {
      return;
    }
    event.preventDefault();
    focusOptionAt(optionsRef.current, next);
  };

  return (
    <div
      ref={optionsRef}
      id="calendar-language-options"
      class={styles.languageOptions}
      role="radiogroup"
      aria-label={t('Calendar language')}
    >
      {entries.map(([code, [name]], index) => (
        <button
          key={code}
          type="button"
          role="radio"
          lang={code}
          tabIndex={code === language ? 0 : -1}
          aria-checked={code === language ? 'true' : 'false'}
          disabled={saving}
          onClick={() => onSelect(code)}
          onKeyDown={(event) => handleKeyDown(event, index)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function LanguageTriggerButton({
  triggerRef,
  open,
  onToggle,
  onOpenFromKeyboard,
}: {
  triggerRef: { current: HTMLButtonElement | null };
  open: boolean;
  onToggle: () => void;
  onOpenFromKeyboard: () => void;
}) {
  return (
    <button
      ref={triggerRef}
      type="button"
      id="calendar-language"
      class={cx(iconButton, open && styles.triggerOpen)}
      aria-label={t('Language')}
      title={t('Language')}
      aria-expanded={open ? 'true' : 'false'}
      aria-haspopup="true"
      aria-controls="calendar-language-menu"
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' && !open) {
          event.preventDefault();
          onOpenFromKeyboard();
        }
      }}
    >
      <svg class={icon} aria-hidden="true">
        <use href="#icon-globe" />
      </svg>
    </button>
  );
}

export function LanguageMenu() {
  const accountId = sessionStore.accountId.value;
  const language = sessionStore.language.value;
  const savedLanguage = sessionStore.profile.value?.language;

  const [open, setOpen] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const focusActiveOnOpenRef = useRef(false);

  const closeMenu = useCallback(() => setOpen(false), []);
  const clearError = useCallback(() => setErrorKey(null), []);
  const showError = useCallback((error: unknown) => {
    if (isAbortError(error)) {
      return;
    }
    setErrorKey(errorMessage(error, SAVE_ERROR));
  }, []);

  const { languageSaving, selectLanguage } = useLanguagePersistence({
    accountId,
    onSelectStart: clearError,
    onError: showError,
  });

  useMenuDismiss(open, containerRef, triggerRef, closeMenu);

  useLayoutEffect(() => {
    setOpen(false);
    setErrorKey(null);
  }, [accountId, savedLanguage]);

  useLayoutEffect(() => {
    if (!open || !focusActiveOnOpenRef.current) {
      return;
    }
    focusActiveOnOpenRef.current = false;
    const active = optionsRef.current?.querySelector<HTMLButtonElement>(
      'button[role="radio"][aria-checked="true"]',
    );
    active?.focus();
  }, [open]);

  const handleSelect = (code: string) => {
    clearLangQuery();
    setOpen(false);
    triggerRef.current?.focus();
    void selectLanguage(code);
  };

  return (
    <div
      ref={containerRef}
      class={styles.languageMenu}
      onFocusOut={(event) => {
        if (
          open &&
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setOpen(false);
        }
      }}
    >
      <LanguageTriggerButton
        triggerRef={triggerRef}
        open={open}
        onToggle={() => setOpen((current) => !current)}
        onOpenFromKeyboard={() => {
          focusActiveOnOpenRef.current = true;
          setOpen(true);
        }}
      />
      <div class={styles.menuAnchor} hidden={!open && !errorKey}>
        <LanguageErrorBanner errorKey={errorKey} onDismiss={clearError} />
        <div
          id="calendar-language-menu"
          class={cx(styles.menuPopover, languageListMotion)}
          hidden={!open}
        >
          <LanguageOptionsList
            optionsRef={optionsRef}
            language={language}
            saving={languageSaving}
            onSelect={handleSelect}
          />
        </div>
      </div>
    </div>
  );
}
