import type { ComponentChildren } from 'preact';
import { ThemeToggle } from '../theme/ThemeControls.js';
import { textLanguageTag } from '../../shared/i18n/languages.js';
import { SOURCE_URL } from '../../shared/config.js';
import { getLanguage, t } from '../i18n/register.js';
import { brandMark, icon, iconButton } from '../ui/controls.styles.js';
import { ConnectLanguagePicker } from './ConnectLanguagePicker.js';
import * as styles from './guide.styles.js';

export interface ConnectShellProps {
  dataChannel?: string | undefined;
  dataAssistant?: string | undefined;
  title: string;
  subtitle: string;
  backLabel: string;
  onBack?: (() => void) | undefined;
  onSelectLanguage?: ((code: string) => void | Promise<void>) | undefined;
  languageSaving?: boolean | undefined;
  errorText?: string | null | undefined;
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
  languageSaving = false,
  errorText = null,
  reassurance = 'Your calendar stays yours. Disconnect any time in Connections.',
  children,
}: ConnectShellProps) {
  const language = getLanguage();
  return (
    <div
      class={styles.assistantShell}
      data-channel={dataChannel}
      data-assistant={dataAssistant}
      lang={textLanguageTag(language)}
    >
      <header class={styles.assistantHeader}>
        <button
          type="button"
          class={styles.guideBack}
          onClick={() => (onBack ? onBack() : location.assign('/'))}
        >
          <span>← </span>
          {t(backLabel)}
        </button>
        <div class={styles.assistantHeaderRight}>
          <span class={styles.assistantBrand}>
            <img
              class={brandMark}
              src="/favicon.svg"
              alt=""
              width={23}
              height={23}
              aria-hidden="true"
            />
            Daymerit
          </span>
          <a
            id="connect-source-link"
            class={iconButton}
            href={SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('Source code')}
            title={t('Source code')}
          >
            <svg class={icon} viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 19c-4 1-4-2-6-2m12 4v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6A4.7 4.7 0 0 0 18.4 6a4.3 4.3 0 0 0-.1-3s-1-.3-3.4 1.3a11.8 11.8 0 0 0-6.2 0C6.3 2.7 5.3 3 5.3 3a4.3 4.3 0 0 0-.1 3A4.7 4.7 0 0 0 4 9.3c0 4.7 2.8 5.7 5.5 6A3 3 0 0 0 8.7 18V21" />
            </svg>
          </a>
          <ThemeToggle location="connect" />
          <ConnectLanguagePicker onSelectLanguage={onSelectLanguage} saving={languageSaving} />
        </div>
      </header>
      {errorText && (
        <p id="connect-page-error" class={styles.guideError} role="alert">
          {t(errorText)}
        </p>
      )}
      <h1 class={styles.assistantTitle} tabIndex={-1}>
        {t(title)}
      </h1>
      <p class={styles.assistantSubtitle}>{t(subtitle)}</p>
      {children}
      <p class={styles.assistantReassurance}>{t(reassurance)}</p>
      <a class={styles.assistantFooterLink} href="/landing">
        {t('About Daymerit')}
      </a>
    </div>
  );
}
