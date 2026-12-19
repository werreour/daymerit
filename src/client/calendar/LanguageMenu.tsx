import { Icon } from '../ui/IconLibrary.js';
import { LanguageOptions, useMenuDismiss } from '../../browser/ui/LanguageOptions.js';
import { cx } from '@linaria/core';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from '../api/transport.js';
import { t } from '../i18n/register.js';
import { useLanguagePersistence } from '../i18n/useLanguagePersistence.js';
import { sessionStore } from '../stores/index.js';
import { iconButton } from '../ui/controls.styles.js';
import { languageListMotion } from '../../browser/ui/LanguagePickerMenu.styles.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import {
  ErrorBanner,
  ErrorDismiss,
  ErrorText,
  Menu,
  LanguageOptionsContainer,
  MenuAnchor,
  MenuPopover,
  triggerOpen,
} from './LanguageMenu.styles.js';

const SAVE_ERROR = 'Could not save your changes. Please try again.';

function LanguageErrorBanner({
  errorKey,
  onDismiss,
}: {
  errorKey: string | null;
  onDismiss: () => void;
}) {
  return (
    <ErrorBanner id="calendar-language-error" role="alert" hidden={!errorKey}>
      <ErrorText>{errorKey ? t(errorKey) : ''}</ErrorText>
      <ErrorDismiss type="button" aria-label={t('Close')} onClick={onDismiss}>
        ×
      </ErrorDismiss>
    </ErrorBanner>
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
      class={cx(iconButton, open && triggerOpen)}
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
      <Icon name="globe" />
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
    setOpen(false);
    triggerRef.current?.focus();
    void selectLanguage(code);
  };

  return (
    <Menu
      ref={containerRef}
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
      <MenuAnchor hidden={!open && !errorKey}>
        <LanguageErrorBanner errorKey={errorKey} onDismiss={clearError} />
        <MenuPopover id="calendar-language-menu" class={languageListMotion} hidden={!open}>
          <LanguageOptionsContainer
            ref={optionsRef}
            id="calendar-language-options"
            role="radiogroup"
            aria-label={t('Calendar language')}
          >
            <LanguageOptions current={language} saving={languageSaving} onSelect={handleSelect} />
          </LanguageOptionsContainer>
        </MenuPopover>
      </MenuAnchor>
    </Menu>
  );
}
