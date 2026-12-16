import { cx } from '@linaria/core';
import { t } from '../i18n/register.js';
import { icon, iconButton, sheetHandle } from '../ui/controls.styles.js';
import * as styles from './SettingsDialog.styles.js';

export function SettingsHeading({
  id,
  title,
  onBack,
  onClose,
  errorText,
}: {
  id: 'connections' | 'settings';
  title: string;
  onBack?: (() => void) | undefined;
  onClose: () => void;
  errorText?: string | null;
}) {
  return (
    <div class={styles.settingsHeading} data-sheet-handle="">
      <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />
      <div class={styles.settingsHeadingRow}>
        {onBack && (
          <button
            type="button"
            class={cx(iconButton, styles.back)}
            id={`${id}-back`}
            aria-label={t('Back')}
            onClick={onBack}
          >
            <svg class={icon} aria-hidden="true">
              <use href="#icon-prev" />
            </svg>
          </button>
        )}
        <h2 id={`${id}-title`}>{title}</h2>
        <button
          class={cx(iconButton, styles.settingsClose)}
          id={`${id}-close`}
          type="button"
          aria-label={t('Close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {id === 'settings' && (
        <p
          id={`${id}-error`}
          class={cx(styles.settingsError, styles.settingsErrorBanner)}
          role="alert"
          hidden={!errorText}
        >
          {errorText ? t(errorText) : ''}
        </p>
      )}
    </div>
  );
}
