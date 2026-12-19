import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Theme } from '../../shared/theme.js';
import {
  activeTheme,
  clearThemePreview,
  previewTheme,
  rememberTheme,
  showTheme,
  storedTheme,
} from '../../browser/theme/theme.js';
import { sessionStore } from '../stores/index.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import { selectLocalTheme, ThemeContext, type ThemeControl } from '../../browser/theme/useTheme.js';

export function ProfileTheme({ children }: { children: ComponentChildren }) {
  const profile = sessionStore.profile.value;
  const accountId = profile?.id;
  const saved = profile?.theme;
  const current = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  const [failedAt, setFailedAt] = useState<ThemeControl | null>(null);

  useLayoutEffect(() => {
    // The head script also runs on public pages, outside this component's bundle.
    const root = document.documentElement;
    root.toggleAttribute('data-profile-theme', Boolean(saved || saving));
    return () => root.removeAttribute('data-profile-theme');
  }, [saved, saving]);

  useLayoutEffect(() => {
    setFailedAt(null);
    setSaving(false);
    return () => {
      if (current.current) {
        current.current.abort();
        showTheme(storedTheme() ?? 'system');
      }
      current.current = null;
    };
  }, [accountId]);

  useLayoutEffect(() => {
    if (saved && !previewTheme() && !current.current) {
      rememberTheme(saved);
    }
  }, [accountId, saved]);

  async function choose(theme: Theme, source: ThemeControl) {
    if (!accountId) {
      selectLocalTheme(theme);
      return;
    }
    if (current.current || (saved === theme && activeTheme() === theme && !previewTheme())) {
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    const previous = activeTheme();
    setSaving(true);
    setFailedAt(null);
    showTheme(theme);
    try {
      await sessionStore.saveProfile({
        theme,
        expectedAccount: accountId,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        clearThemePreview();
        rememberTheme(theme);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        showTheme(previous);
        setFailedAt(isAbortError(error) ? null : source);
      }
    } finally {
      if (!controller.signal.aborted) {
        current.current = null;
        setSaving(false);
      }
    }
  }

  return (
    <ThemeContext.Provider
      value={{
        choose: (theme, source) => void choose(theme, source),
        saving,
        failedAt,
        dismissError: () => setFailedAt(null),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
