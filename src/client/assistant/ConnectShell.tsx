import { infoLink } from '../info-link.js';
import type { ComponentChildren } from 'preact';
import { ThemeToggle } from '../theme/ThemeControls.js';
import { textLanguageTag } from '../../shared/i18n/languages.js';
import { Brand, SourceLink } from '../ui/Brand.js';
import { getLanguage, t } from '../i18n/register.js';
import { ConnectLanguagePicker } from './ConnectLanguagePicker.js';
import {
  AssistantBrand,
  AssistantFooterLink,
  AssistantHeader,
  AssistantHeaderRight,
  AssistantReassurance,
  AssistantShell,
  AssistantSubtitle,
  AssistantTitle,
  GuideBack,
  GuideError,
} from './guide.styles.js';

export interface GuideControls {
  backLabel: string;
  onBack: () => void;
  onSelectLanguage: (code: string) => Promise<void>;
  languageSaving: boolean;
  errorText: string | null;
}

interface ConnectShellProps extends GuideControls {
  dataChannel?: string | undefined;
  dataAssistant?: string | undefined;
  title: string;
  subtitle: string;
  reassurance?: string | undefined;
  children: ComponentChildren;
}

export function ConnectShell({
  dataChannel,
  dataAssistant,
  title,
  subtitle,
  backLabel,
  onBack,
  onSelectLanguage,
  languageSaving,
  errorText,
  reassurance = 'Your calendar stays yours. Disconnect any time in Connections.',
  children,
}: ConnectShellProps) {
  const language = getLanguage();
  return (
    <AssistantShell
      data-channel={dataChannel}
      data-assistant={dataAssistant}
      lang={textLanguageTag(language)}
    >
      <AssistantHeader>
        <GuideBack type="button" onClick={onBack}>
          <span>← </span>
          {t(backLabel)}
        </GuideBack>
        <AssistantHeaderRight>
          <AssistantBrand>
            <Brand />
          </AssistantBrand>
          <SourceLink id="connect-source-link" />
          <ThemeToggle location="connect" />
          <ConnectLanguagePicker onSelectLanguage={onSelectLanguage} saving={languageSaving} />
        </AssistantHeaderRight>
      </AssistantHeader>
      {errorText && (
        <GuideError id="connect-page-error" role="alert">
          {t(errorText)}
        </GuideError>
      )}
      <AssistantTitle tabIndex={-1}>{t(title)}</AssistantTitle>
      <AssistantSubtitle>{t(subtitle)}</AssistantSubtitle>
      {children}
      <AssistantReassurance>{t(reassurance)}</AssistantReassurance>
      <AssistantFooterLink href={infoLink('/')}>{t('About Daymerit')}</AssistantFooterLink>
    </AssistantShell>
  );
}
