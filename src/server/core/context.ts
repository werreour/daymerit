import type { OAuthAccessRow } from '../models/oauth.js';
import type { Env, Session, User } from './types.js';
import type { Calendar } from '../use-cases/calendar.js';

export interface AppContext {
  Bindings: Env;
  Variables: {
    mcpPrincipal: OAuthAccessRow;
    session: Session;
    user: User;
    emailVerified: boolean;
    calendar: Calendar;
  };
}
