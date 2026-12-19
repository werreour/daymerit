import type { OAuthAccessRow } from '../models/oauth.js';
import type { ShortcutPrincipal } from '../models/shortcuts.js';
import type { Env, Session, User } from './types.js';
import type { Calendar } from '../use-cases/calendar.js';

export interface AppContext {
  Bindings: Env;
  Variables: {
    mcpPrincipal: OAuthAccessRow;
    shortcutPrincipal: ShortcutPrincipal;
    session: Session;
    user: User;
    emailVerified: boolean;
    replayScope: string;
    calendar: Calendar;
  };
}
