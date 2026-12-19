import { t } from '../i18n/register.js';
import { infoLink } from '../info-link.js';
import { LegalNav } from './controls.styles.js';

export function LegalLinks({ className }: { className: string }) {
  return (
    <LegalNav class={className} aria-label="Daymerit">
      <a href={infoLink('/')}>{t('About Daymerit')}</a>
      <a href={infoLink('/terms')}>{t('Terms of use')}</a>
      <a href={infoLink('/privacy')}>{t('Privacy')}</a>
    </LegalNav>
  );
}
