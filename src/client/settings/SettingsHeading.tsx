import { Icon } from '../ui/IconLibrary.js';
import { SheetHandle, SheetClose } from '../ui/SheetControls.js';
import {
  Back,
  SettingsErrorBanner,
  HeadingContainer,
  SettingsHeadingRow,
} from './SettingsHeading.styles.js';
import { t } from '../i18n/register.js';
import { iconButton } from '../ui/controls.styles.js';
import { dialogError } from '../ui/Dialog.styles.js';

export function SettingsHeading({
  id,
  active = true,
  title,
  onBack,
  onClose,
  errorText,
}: {
  id: 'connections' | 'settings';
  active?: boolean;
  title: string;
  onBack?: (() => void) | undefined;
  onClose: () => void;
  errorText?: string | null;
}) {
  return (
    <HeadingContainer data-sheet-handle="">
      <SheetHandle />
      <SettingsHeadingRow>
        {onBack && (
          <Back
            type="button"
            class={iconButton}
            id={active ? `${id}-back` : undefined}
            aria-label={t('Back')}
            onClick={onBack}
          >
            <Icon name="prev" />
          </Back>
        )}
        <h2 id={active ? `${id}-title` : undefined}>{title}</h2>
        <SheetClose id={active ? `${id}-close` : undefined} onClose={onClose} />
      </SettingsHeadingRow>
      {id === 'settings' && (
        <SettingsErrorBanner
          id={active ? `${id}-error` : undefined}
          class={dialogError}
          role="alert"
          hidden={!errorText}
        >
          {errorText ? t(errorText) : ''}
        </SettingsErrorBanner>
      )}
    </HeadingContainer>
  );
}
