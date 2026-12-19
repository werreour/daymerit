import { LanguagePickerMenu } from '../../browser/ui/LanguagePickerMenu.js';
import { languages } from '../../shared/i18n/languages.js';
import { languagePicker } from './LanguagePicker.styles.js';
import { currentLanguage, setLandingLanguage, text } from './copy.js';

export function LanguagePicker() {
  const current = currentLanguage.value;
  return (
    <LanguagePickerMenu
      current={current}
      label={text('Language')}
      triggerLabel={text('Language: {language}', { language: languages[current]?.[0] ?? '' })}
      className={languagePicker}
      onSelect={setLandingLanguage}
    />
  );
}
