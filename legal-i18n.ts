import { catalogs } from './i18n.js';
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
