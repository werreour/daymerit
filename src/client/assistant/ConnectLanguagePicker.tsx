import { LanguagePickerMenu } from '../../browser/ui/LanguagePickerMenu.js';
import { getLanguage, languages, t } from '../i18n/register.js';
import { connectLanguagePicker } from './ConnectLanguagePicker.styles.js';

export interface ConnectLanguagePickerProps {
  onSelectLanguage: (code: string) => Promise<void>;
  saving: boolean;
}

export function ConnectLanguagePicker({ onSelectLanguage, saving }: ConnectLanguagePickerProps) {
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
      onSelect={onSelectLanguage}
    />
  );
}
