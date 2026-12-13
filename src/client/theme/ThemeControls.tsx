import { useRef } from 'preact/hooks';
import { cx } from '@linaria/core';
import { THEMES, type Theme } from '../../shared/theme.js';
import { t } from '../i18n/register.js';
import { icon, iconButton } from '../ui/controls.styles.js';
import * as styles from './ThemeControls.styles.js';
import { useTheme } from './useTheme.js';

const labels = { system: 'System', light: 'Light', dark: 'Dark' };

function ThemeIcon({ mode }: { mode: Theme }) {
  return (
    <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
      {mode === 'system' && <path d="M3 5h18v12H3zM12 17v3M8 20h8" />}
      {mode === 'dark' && <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z" />}
      {mode === 'light' && (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
        </>
      )}
    </svg>
  );
}

function SaveError({ onDismiss }: { onDismiss?: (() => void) | undefined }) {
  return (
    <span role="alert" class={styles.error}>
      {t('Could not save your changes. Please try again.')}
      {onDismiss && (
        <button type="button" class={iconButton} aria-label={t('Close')} onClick={onDismiss}>
          ×
        </button>
      )}
    </span>
  );
}

export function ThemeToggle({ location }: { location: 'calendar' | 'auth' | 'connect' }) {
  const { dark, choose, saving, failed, dismissError } = useTheme(location);
  const toggle = useRef<HTMLButtonElement>(null);
  const label = t('Dark mode');
  return (
    <div class={styles.toggle} data-switch={location}>
      <button
        type="button"
        id={`${location}-theme`}
        ref={toggle}
        aria-pressed={dark}
        class={cx(iconButton, styles.toggleButton)}
        aria-label={label}
        title={label}
        aria-disabled={saving}
        onClick={() => choose(dark ? 'light' : 'dark')}
      >
        <ThemeIcon mode={dark ? 'light' : 'dark'} />
      </button>
      {failed && (
        <SaveError
          onDismiss={() => {
            dismissError?.();
            toggle.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}

export function ThemeSettings() {
  const { preference, choose, saving, failed } = useTheme('settings');
  return (
    <fieldset id="settings-theme" class={styles.settings}>
      <legend>{t('Theme')}</legend>
      <div>
        {THEMES.map((mode) => (
          <label key={mode}>
            <input
              type="radio"
              name="theme"
              value={mode}
              checked={mode === preference}
              disabled={saving && mode !== preference}
              onClick={() => choose(mode)}
            />
            <span>
              <ThemeIcon mode={mode} />
              {t(labels[mode])}
            </span>
          </label>
        ))}
      </div>
      {failed && <SaveError />}
    </fieldset>
  );
}
