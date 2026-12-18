import { ApprovalDialog } from './auth/ApprovalDialog.js';
import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from './api/transport.js';
import { AssistantGuide } from './assistant/guide.js';
import { assistantScreen } from './assistant/guide.styles.js';
import { MessengersConnectPage } from './assistant/MessengersConnectPage.js';
import { SiriConnectPage } from './assistant/SiriConnectPage.js';
import { AuthScreen } from './auth/AuthScreen.js';
import { OAuthConsentDialog } from './auth/OAuthConsentDialog.js';
import { revealApp } from './boot.js';
import { CalendarScreen } from './calendar/CalendarScreen.js';
import type { ConnectChannel } from './calendar/model.js';
import { MonthPickerDialog } from './calendar/MonthPickerDialog.js';
import { SidePanel } from './calendar/SidePanel.js';
import { warmFormatters } from './i18n/formatters.js';
import { getLanguage, getLocale, syncDocumentLanguage } from './i18n/register.js';
import { useLanguagePersistence } from './i18n/useLanguagePersistence.js';
import { ConnectionsDialog } from './settings/ConnectionsDialog.js';
import { SettingsDialog } from './settings/SettingsDialog.js';
import { SettingsMcpSection } from './settings/SettingsMcpSection.js';
import { navigationStore, sessionStore } from './stores/index.js';
import { ProfileTheme } from './theme/ProfileTheme.js';
import { IconLibrary } from './ui/IconLibrary.js';
import { isAbortError } from './ui/useAbortLifetime.js';

function useAppLifecycle() {
  const isGuide = navigationStore.isGuide.value;
  const panelOpen = navigationStore.panelOpen.value;
  const compact = sessionStore.compact.value;
  const bootSettled = sessionStore.bootSettled.value;

  useLayoutEffect(() => {
    syncDocumentLanguage();
    return navigationStore.mount();
  }, []);

  useEffect(() => sessionStore.mountBrowserListeners(), []);

  useLayoutEffect(() => {
    document.body.classList.toggle('assistant-active', isGuide);
    document.body.classList.toggle('panel-open', panelOpen && !compact);
  }, [isGuide, panelOpen, compact]);

  useLayoutEffect(() => {
    if (bootSettled) {
      void revealApp();
      const warm = () => warmFormatters(getLanguage(), getLocale());
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(warm, { timeout: 1000 });
      } else {
        setTimeout(warm, 150);
      }
    }
  }, [bootSettled]);
}

function AppLifecycle() {
  useAppLifecycle();
  return null;
}

function syncMcpConnectionState(id: string, hasAny: boolean) {
  sessionStore.setProfile((current) =>
    current.id === id ? { ...current, hasMcpConnection: hasAny } : current,
  );
}

function ConnectChannelView({
  channel,
  navState,
  profile,
  accountId,
  backLabel,
  pageError,
  languageSaving,
  onSelectLanguage,
  onError,
  onClearError,
}: {
  channel: ConnectChannel;
  navState: typeof navigationStore.navState.value;
  profile: typeof sessionStore.profile.value;
  accountId: string | null;
  backLabel: string;
  pageError: string | null;
  languageSaving: boolean;
  onSelectLanguage: (code: string) => Promise<void>;
  onError: (error: unknown) => void;
  onClearError: () => void;
}) {
  const baseRoute = {
    view: navState.route.view,
    anchor: navState.route.anchor,
    ...(navState.route.monthAnchor ? { monthAnchor: navState.route.monthAnchor } : {}),
    screen: 'connect' as const,
  };
  if (channel === 'messengers') {
    return (
      <MessengersConnectPage
        key={accountId ?? 'signed-out'}
        profile={profile}
        onProfileChange={sessionStore.setProfile}
        onError={onError}
        onClearError={onClearError}
        onSelectLanguage={onSelectLanguage}
        languageSaving={languageSaving}
        errorText={pageError}
        backLabel={backLabel}
        onBack={navigationStore.leaveConnectGuide}
      />
    );
  }
  if (channel === 'siri') {
    return (
      <SiriConnectPage
        key={accountId ?? 'signed-out'}
        platform={navState.route.platform ?? 'ios'}
        onSelectPlatform={(platform) =>
          navigationStore.navigate({ ...baseRoute, channel: 'siri', platform }, { replace: true })
        }
        profile={profile}
        onProfileChange={sessionStore.setProfile}
        onError={onError}
        onClearError={onClearError}
        onSelectLanguage={onSelectLanguage}
        languageSaving={languageSaving}
        errorText={pageError}
        backLabel={backLabel}
        onBack={navigationStore.leaveConnectGuide}
      />
    );
  }
  return (
    <AssistantGuide
      selected={navState.route.assistant}
      onSelect={(assistant) =>
        navigationStore.navigate({ ...baseRoute, channel: 'mcp', assistant }, { replace: true })
      }
      onSelectLanguage={onSelectLanguage}
      languageSaving={languageSaving}
      languageError={pageError}
      onBack={navigationStore.leaveConnectGuide}
      backLabel={backLabel}
      connectedApps={
        <SettingsMcpSection
          key={accountId ?? 'signed-out'}
          profile={profile}
          onError={onError}
          onClearError={onClearError}
          onHasConnectionsChange={syncMcpConnectionState}
        />
      }
    />
  );
}

function AssistantScreenContent() {
  const navState = navigationStore.navState.value;
  const guideReturnMode = navigationStore.guideReturnMode.value;
  const profile = sessionStore.profile.value;
  const accountId = profile?.id ?? null;
  const channel = navState.route.channel ?? 'mcp';
  const backLabel = guideReturnMode === 'calendar' ? 'Back to calendar' : 'Back to Connections';
  const sectionRef = useRef<HTMLElement>(null);
  // Remember how this page opened across profile refreshes and tab switches.
  const snapshotEntry = useRef(
    navState.previous?.modal === 'connections' &&
      typeof document.startViewTransition === 'function',
  );
  const [pageError, setPageError] = useState<string | null>(null);
  const clearPageError = useCallback(() => setPageError(null), []);
  const showPageError = useCallback((error: unknown) => {
    if (!isAbortError(error)) {
      setPageError(errorMessage(error));
    }
  }, []);
  const { languageSaving, selectLanguage } = useLanguagePersistence({
    accountId,
    onError: showPageError,
    onSelectStart: clearPageError,
  });

  useLayoutEffect(() => {
    setPageError(null);
  }, [accountId, channel]);

  useLayoutEffect(() => {
    // Only on entry. Switching guide tabs also changes restoreFocus.
    if (navigationStore.navState.peek().restoreFocus) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      sectionRef.current?.querySelector('h1')?.focus({ preventScroll: true });
    }
  }, []);

  return (
    <section
      ref={sectionRef}
      data-snapshot-entry={snapshotEntry.current || undefined}
      id="assistant-screen"
      class={cx(assistantScreen, 'assistant-screen')}
    >
      <ConnectChannelView
        channel={channel}
        navState={navState}
        profile={profile}
        accountId={accountId}
        backLabel={backLabel}
        pageError={pageError}
        languageSaving={languageSaving}
        onSelectLanguage={selectLanguage}
        onError={showPageError}
        onClearError={clearPageError}
      />
    </section>
  );
}

function AssistantScreen() {
  const isGuide = navigationStore.isGuide.value;
  if (!isGuide) {
    return <section id="assistant-screen" class={cx(assistantScreen, 'assistant-screen')} hidden />;
  }
  return <AssistantScreenContent />;
}

export function AppShell() {
  return (
    <ProfileTheme>
      <AppLifecycle />
      <IconLibrary />
      <CalendarScreen />
      <AssistantScreen />
      <SidePanel />
      <AuthScreen />
      <MonthPickerDialog />
      <ConnectionsDialog />
      <SettingsDialog />
      <OAuthConsentDialog />
      <ApprovalDialog />
    </ProfileTheme>
  );
}
