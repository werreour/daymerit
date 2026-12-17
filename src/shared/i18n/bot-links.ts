import { normalizeLanguage } from './languages.js';
import messages from './bot-links.json' with { type: 'json' };
export function linkCopy(language: unknown) {
  return messages[normalizeLanguage(language)];
}
