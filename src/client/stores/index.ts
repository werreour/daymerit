import { createCalendarStore } from './calendar-store.js';
import { createNavigationStore } from './navigation-store.js';
import { createSessionStore } from './session-store.js';

export {
  createCalendarStore,
  type CalendarApiDeps,
  type CalendarStore,
  type EventWindowState,
} from './calendar-store.js';
export {
  createNavigationStore,
  type NavigationEnvironment,
  type NavigationRouter,
  type NavigationStore,
  type NavigationTransition,
  type RouteState,
} from './navigation-store.js';
export {
  createSessionStore,
  type AppPhase,
  type AuthBootstrap,
  type AuthMode,
  type OAuthRequest,
  type ProfileSetter,
  type ProfileUpdate,
  type SessionApiDeps,
  type SessionEnvironment,
  type SessionStore,
} from './session-store.js';

export const calendarStore = createCalendarStore();
export const sessionStore = createSessionStore(calendarStore);
export const navigationStore = createNavigationStore(sessionStore, calendarStore);

calendarStore.connectSession({
  reloadSession: () => {
    void sessionStore.refresh();
  },
  setSyncError: (copy) => sessionStore.setSyncError(copy),
  onEventResolved: () => sessionStore.bumpSnapshotVersion(),
  isSessionBusy: () => sessionStore.isRefreshing(),
});
