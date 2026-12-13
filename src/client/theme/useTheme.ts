import { createContext } from 'preact';
import { useContext, useLayoutEffect, useState } from 'preact/hooks';
import type { Theme } from '../../shared/theme.js';
import { activeTheme, clearThemePreview, rememberTheme } from '../../sw/browser/theme.js';

export type ThemeControl = 'settings' | 'calendar' | 'auth' | 'connect' | 'landing';

interface ThemeActions {
  saving: boolean;
  failedAt: ThemeControl | null;
  dismissError?: () => void;
  choose: (theme: Theme, source: ThemeControl) => void;
}

export function selectLocalTheme(theme: Theme) {
  clearThemePreview();
  rememberTheme(theme);
}

// Public pages share the browser preference without loading an account.
export const ThemeContext = createContext<ThemeActions>({
  saving: false,
  failedAt: null,
  choose: selectLocalTheme,
});

export function useTheme(source: ThemeControl) {
  const actions = useContext(ThemeContext);
  const [state, setState] = useState<{ preference: Theme; dark: boolean }>({
    preference: 'system',
    dark: false,
  });
  useLayoutEffect(() => {
    const sync = () =>
      setState({
        preference: activeTheme(),
        dark: document.documentElement.classList.contains('dark'),
      });
    sync();
    document.addEventListener('daymerit:theme', sync);
    return () => document.removeEventListener('daymerit:theme', sync);
  }, []);
  return {
    ...state,
    saving: actions.saving,
    failed: actions.failedAt === source,
    dismissError: actions.dismissError,
    choose: (theme: Theme) => actions.choose(theme, source),
  };
}
