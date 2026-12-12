import { LanguagePickerMenu } from '../ui/LanguagePickerMenu.js';
import { getLanguage, languages, setLanguage, t } from '../i18n/register.js';
import { connectLanguagePicker } from './ConnectLanguagePicker.styles.js';

function clearLangQuery() {
  const url = new URL(location.href);
  if (!url.searchParams.has('lang')) {
    return;
  }
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
}

export interface ConnectLanguagePickerProps {
  onSelectLanguage?: ((code: string) => void | Promise<void>) | undefined;
  saving?: boolean | undefined;
}

export function ConnectLanguagePicker({
  onSelectLanguage,
  saving = false,
}: ConnectLanguagePickerProps) {
  const current = getLanguage();
  const language = languages[current]?.[0] ?? 'English';
  return (
    <LanguagePickerMenu
      current={current}
      label={t('Language')}
      triggerLabel={t('Language: {language}', { language })}
      connect
      className={connectLanguagePicker}
      saving={saving}
      onSelect={(code) => {
        clearLangQuery();
        if (onSelectLanguage) {
          void onSelectLanguage(code);
        } else {
          setLanguage(code);
        }
      }}
    />
  );
}
