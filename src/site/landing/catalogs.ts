import type { TranslationResources } from '../../shared/i18n/engine.js';
import en from './locales/en.json' with { type: 'json' };
import zh from './locales/zh.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import pt from './locales/pt.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };
import uk from './locales/uk.json' with { type: 'json' };

export type LandingKey = keyof typeof en;
export const landingCatalogs: TranslationResources<LandingKey> = {
  en,
  zh,
  es,
  fr,
  pt,
  ru,
  de,
  ja,
  it,
  uk,
};
