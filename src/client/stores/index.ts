import { createCalendarStore } from './calendar-store.js';
import { createNavigationStore } from './navigation-store.js';
import { createSessionStore } from './session-store.js';

export { createCalendarStore, type CalendarApiDeps } from './calendar-store.js';
export {
  createNavigationStore,
  type NavigationEnvironment,
  type RouteState,
} from './navigation-store.js';
export {
  createSessionStore,
  type AuthMode,
  type OAuthRequest,
  type ProfileSetter,
  type SessionApiDeps,
  type SessionEnvironment,
} from './session-store.js';

export const calendarStore = createCalendarStore();
export const sessionStore = createSessionStore(calendarStore);
export const navigationStore = createNavigationStore(sessionStore, calendarStore);

calendarStore.connectSession({
  reloadSession: () => {
    void sessionStore.refresh();
  },
  setSyncError: (copy) => sessionStore.setSyncError(copy),
  isSessionBusy: () => sessionStore.isRefreshing(),
});
