import { Icon } from './IconLibrary.js';
import { SOURCE_URL } from '../../shared/config.js';
import { t } from '../i18n/register.js';
import { BrandMark, iconButton } from './controls.styles.js';

export function Brand() {
  return (
    <>
      <BrandMark src="/favicon.svg" width={23} height={23} alt="" aria-hidden="true" />
      Daymerit
    </>
  );
}

export function SourceLink({ id }: { id: string }) {
  const title = t('Source code');
  return (
    <a
      id={id}
      class={iconButton}
      href={SOURCE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={title}
      title={title}
    >
      <Icon name="github" />
    </a>
  );
}
