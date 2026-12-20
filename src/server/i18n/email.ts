import { createFixedCatalogTranslator } from '../../shared/i18n/engine.js';
import { normalizeLanguage } from '../../shared/i18n/languages.js';
import { resources } from './catalogs.js';

type EmailCopyKey =
  | 'verifySubject'
  | 'verifyIntro'
  | 'resetSubject'
  | 'resetIntro'
  | 'changeEmailSubject'
  | 'changeEmailIntro'
  | 'footer';

export type EmailCopyKind = 'verify' | 'reset' | 'change_email';

const translate = await createFixedCatalogTranslator<EmailCopyKey>(resources('email'));

export function emailCopy(language: string, kind: EmailCopyKind) {
  const code = normalizeLanguage(language);
  if (kind === 'change_email') {
    return {
      subject: translate(code, 'changeEmailSubject'),
      intro: translate(code, 'changeEmailIntro'),
      footer: translate(code, 'footer'),
    };
  }
  return {
    subject: translate(code, kind === 'reset' ? 'resetSubject' : 'verifySubject'),
    intro: translate(code, kind === 'reset' ? 'resetIntro' : 'verifyIntro'),
    footer: translate(code, 'footer'),
  };
}
