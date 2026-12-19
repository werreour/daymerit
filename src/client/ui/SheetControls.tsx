import { cx } from '@linaria/core';
import { t } from '../i18n/register.js';
import { iconButton, sheetHandle, CloseButton } from './controls.styles.js';

export function SheetHandle() {
  return <div class={sheetHandle} data-sheet-handle="" aria-hidden="true" />;
}

export function SheetClose({
  id,
  onClose,
  className,
  title,
}: {
  id: string | undefined;
  onClose: () => void;
  className?: string;
  title?: string;
}) {
  return (
    <CloseButton
      class={cx(iconButton, className)}
      id={id}
      type="button"
      aria-label={t('Close')}
      title={title}
      onClick={onClose}
    >
      ×
    </CloseButton>
  );
}
