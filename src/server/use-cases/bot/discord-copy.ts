import { normalizeLanguage } from '../../../shared/i18n/languages.js';

import copy from '../../../shared/i18n/discord.json' with { type: 'json' };
export function discordCopy(language: string) {
  return copy[normalizeLanguage(language)];
}
