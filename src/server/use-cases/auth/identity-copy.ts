import { languageCode } from '../../models/users.js';

import catalogs from '../../../shared/i18n/identity.json' with { type: 'json' };
type Key = keyof typeof catalogs.en;
export function identityCopy(language: unknown, key: Key): string {
  return catalogs[languageCode(language)][key];
}
