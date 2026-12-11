import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api/transport.js';
import { AssistantGuide } from './assistant/guide.js';
import { assistantScreen } from './assistant/guide.styles.js';
import { AuthScreen } from './auth/AuthScreen.js';
import { OAuthConsentDialog } from './auth/OAuthConsentDialog.js';
import { revealApp } from './boot.js';
import { CalendarScreen } from './calendar/CalendarScreen.js';
import { MonthPickerDialog } from './calendar/MonthPickerDialog.js';
import { SidePanel } from './calendar/SidePanel.js';
import { syncDocumentLanguage } from './i18n/register.js';
import { useLanguagePersistence } from './i18n/useLanguagePersistence.js';
import { ConnectionsDialog } from './settings/ConnectionsDialog.js';
import { SettingsDialog } from './settings/SettingsDialog.js';
import { navigationStore, sessionStore } from './stores/index.js';
import { IconLibrary } from './ui/IconLibrary.js';

function useAppLifecycle() {
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;
  const bootSettled = sessionStore.bootSettled.value;

  useLayoutEffect(() => {
    syncDocumentLanguage();
    return navigationStore.mount();
  }, []);

  useEffect(() => sessionStore.mountBrowserListeners(), []);

  useLayoutEffect(() => {
    document.body.classList.toggle('assistant-active', isGuide);
    document.body.classList.toggle('panel-open', panelOpen);
  }, [isGuide, panelOpen]);

  useLayoutEffect(() => {
    if (bootSettled) {
      void revealApp();
    }
  }, [bootSettled]);
}

function AssistantScreen() {
  const isGuide = navigationStore.isGuide.value;
  const navState = navigationStore.navState.value;
  const accountId = sessionStore.profile.value?.id ?? null;
  const sectionRef = useRef<HTMLElement>(null);
  const wasGuideRef = useRef(false);
  const [languageError, setLanguageError] = useState<string | null>(null);
  const clearLanguageError = useCallback(() => setLanguageError(null), []);
  const showLanguageError = useCallback((error: unknown) => {
    setLanguageError(errorMessage(error));
  }, []);
  const { languageSaving, selectLanguage } = useLanguagePersistence({
    accountId,
    setProfile: sessionStore.setProfile,
    onError: showLanguageError,
    onSelectStart: clearLanguageError,
  });

  useLayoutEffect(() => {
    setLanguageError(null);
  }, [accountId, isGuide]);

  useLayoutEffect(() => {
    const wasGuide = wasGuideRef.current;
    wasGuideRef.current = isGuide;
    if (isGuide && !wasGuide && navState.restoreFocus) {
      sectionRef.current?.querySelector('h1')?.focus({ preventScroll: true });
    }
  }, [isGuide, navState.restoreFocus]);

  return (
    <section
      ref={sectionRef}
      id="assistant-screen"
      class={cx(assistantScreen, 'assistant-screen')}
      hidden={!isGuide}
    >
      {isGuide && (
        <AssistantGuide
          selected={navState.route.assistant}
          onSelect={(assistant) =>
            navigationStore.navigate({ ...navState.route, assistant }, { replace: true })
          }
          onSelectLanguage={selectLanguage}
          languageSaving={languageSaving}
          languageError={languageError}
          onBack={navigationStore.leaveConnectGuide}
          backLabel="Back to Connections"
        />
      )}
    </section>
  );
}

export function AppShell() {
  useAppLifecycle();
  return (
    <>
      <IconLibrary />
      <CalendarScreen />
      <AssistantScreen />
      <SidePanel />
      <AuthScreen />
      <MonthPickerDialog />
      <ConnectionsDialog />
      <SettingsDialog />
      <OAuthConsentDialog />
    </>
  );
}
