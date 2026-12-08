import { catalogs } from './index.js';
const labels: Record<string, [string, string]> = {
  ru: ['Условия использования', 'Конфиденциальность'],
  es: ['Condiciones de uso', 'Privacidad'],
  pt: ['Termos de utilização', 'Privacidade'],
  fr: ['Conditions d’utilisation', 'Confidentialité'],
  de: ['Nutzungsbedingungen', 'Datenschutz'],
  it: ['Termini di utilizzo', 'Privacy'],
  uk: ['Умови використання', 'Конфіденційність'],
  ja: ['利用規約', 'プライバシー'],
  zh: ['使用条款', '隐私'],
};
for (const [language, [terms, privacy]] of Object.entries(labels)) {
  const catalog = catalogs[language];
  if (catalog) Object.assign(catalog, { 'Terms of use': terms, Privacy: privacy });
}

const agreement: Record<string, [string, string, string]> = {
  ru: [
    'Я принимаю',
    'и',
    'Примите условия использования и политику конфиденциальности для регистрации.',
  ],
  es: [
    'Acepto',
    'y',
    'Acepta las condiciones de uso y la política de privacidad para registrarte.',
  ],
  pt: [
    'Aceito',
    'e',
    'Aceite os termos de utilização e a política de privacidade para se registar.',
  ],
  fr: [
    'J’accepte',
    'et',
    'Acceptez les conditions d’utilisation et la politique de confidentialité pour vous inscrire.',
  ],
  de: [
    'Ich akzeptiere',
    'und',
    'Akzeptiere die Nutzungsbedingungen und den Datenschutz, um dich zu registrieren.',
  ],
  it: [
    'Accetto',
    'e',
    'Accetta i termini di utilizzo e l’informativa sulla privacy per registrarti.',
  ],
  uk: [
    'Я приймаю',
    'та',
    'Прийміть умови використання та політику конфіденційності для реєстрації.',
  ],
  ja: ['同意します：', 'および', '登録するには利用規約とプライバシー通知に同意してください。'],
  zh: ['我同意', '和', '请同意使用条款和隐私声明以注册。'],
};
for (const [language, [prefix, conjunction, error]] of Object.entries(agreement)) {
  const catalog = catalogs[language];
  if (catalog)
    Object.assign(catalog, {
      'I agree to the': prefix,
      and: conjunction,
      'Agree to the Terms of use and Privacy notice to register.': error,
    });
}

const privacyAcknowledgement: Record<string, [string, string]> = {
  ru: ['и прочитал раздел', 'Конфиденциальность'],
  es: ['y he leído el', 'Aviso de privacidad'],
  pt: ['e li o', 'Aviso de privacidade'],
  fr: ['et j’ai lu la', 'Notice de confidentialité'],
  de: ['und habe die folgenden Hinweise gelesen:', 'Datenschutzhinweise'],
  it: ['e ho letto l’', 'Informativa sulla privacy'],
  uk: ['і прочитав розділ', 'Конфіденційність'],
  ja: ['確認しました：', 'プライバシー通知'],
  zh: ['并已阅读', '隐私声明'],
};
for (const [language, [acknowledgement, title]] of Object.entries(privacyAcknowledgement)) {
  const catalog = catalogs[language];
  if (catalog)
    Object.assign(catalog, {
      'and have read the': acknowledgement,
      'Privacy notice': title,
    });
}
