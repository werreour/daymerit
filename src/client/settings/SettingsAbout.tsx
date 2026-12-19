import { Icon } from '../ui/IconLibrary.js';
import { SUPPORT_EMAIL } from '../../browser/site.js';
import { SOURCE_URL } from '../../shared/config.js';
import { t } from '../i18n/register.js';
import { InlineLink, sourceLink } from '../ui/controls.styles.js';
import { FooterContainer } from './SettingsAbout.styles.js';

export function SettingsFooter({ hidden }: { hidden: boolean }) {
  return (
    <FooterContainer id="settings-footer" hidden={hidden}>
      <a
        class={sourceLink}
        id="source-link"
        href={SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Icon name="github" />
        <span>{t('Source code')}</span>
      </a>
      <InlineLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</InlineLink>
    </FooterContainer>
  );
}
