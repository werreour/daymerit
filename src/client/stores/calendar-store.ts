import { batch, computed, signal } from '@preact/signals';
import {
  getCalendarOverview,
  getEventById,
  getEventsPage,
  type Activity,
  type ActivityPage,
  type CalendarDaySummary,
  type CalendarOverview,
} from '../api/calendar.js';
import { isConflictError, isUnauthorizedError, type ConditionalResult } from '../api/transport.js';
import {
  eventWindowForRoute,
  visibleMonthForRoute,
  type EventWindow,
  type Route,
} from '../calendar/model.js';

export interface EventWindowState {
  key: string | null;
  from: string;
  to: string;
  events: Activity[];
  nextCursor: string | null;
  snapshot: number | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

export interface CalendarApiDeps {
  getCalendarOverview: typeof getCalendarOverview;
  getEventsPage: typeof getEventsPage;
  getEventById: typeof getEventById;
}

export interface CalendarSessionBridge {
  reloadSession: () => void;
  setSyncError: (copy: string | null) => void;
  onEventResolved: () => void;
  isSessionBusy?: () => boolean;
}

export interface SessionCalendarCommit {
  accountId: string;
  switchedAccount: boolean;
  overviewMonth: string;
  overviewResult: ConditionalResult<CalendarOverview>;
  redirectMonth: string | null;
  eventWindow: EventWindow | null;
  eventWindowResult: ConditionalResult<ActivityPage> | null;
  resolvedEvent: Activity | null;
  missingEventId: string | null;
}

function createEmptyEventWindow(): EventWindowState {
  return {
    key: null,
    from: '',
    to: '',
    events: [],
    nextCursor: null,
    snapshot: null,
    loading: false,
    loadingMore: false,
    error: null,
  };
}

function buildTotals(days: readonly CalendarDaySummary[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const day of days) {
    if (day.count > 0) {
      sums.set(day.date, day.points);
    }
  }
  return sums;
}

function buildEventsIndex(
  list: readonly Activity[],
  resolved: ReadonlyMap<string, Activity>,
): Map<string, Activity> {
  const index = new Map<string, Activity>(resolved);
  for (const event of list) {
    index.set(event.id, event);
  }
  return index;
}

class RequestLane<K> {
  private controller: AbortController | null = null;
  private generation = 0;
  private pendingKey: K | null = null;

  get pending(): K | null {
    return this.pendingKey;
  }

  abort() {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.pendingKey = null;
  }

  start(key: K | null) {
    this.abort();
    const controller = new AbortController();
    const generation = this.generation;
    this.controller = controller;
    this.pendingKey = key;
    return {
      signal: controller.signal,
      isActive: () => !controller.signal.aborted && generation === this.generation,
      finish: () => {
        if (this.controller === controller) {
          this.controller = null;
          this.pendingKey = null;
        }
      },
    };
  }
}

const MAX_CACHED_EVENT_WINDOWS = 32;

interface CachedEventWindow {
  window: EventWindowState;
  etag: string | null;
  seenCursors: ReadonlySet<string>;
}

const defaultApi: CalendarApiDeps = { getCalendarOverview, getEventsPage, getEventById };
const defaultBridge: CalendarSessionBridge = {
  reloadSession: () => {},
  setSyncError: () => {},
  onEventResolved: () => {},
  isSessionBusy: () => false,
};

export class CalendarStore {
  readonly overviewMonth = signal<string | null>(null);
  readonly overviewDays = signal<CalendarDaySummary[]>([]);
  readonly availableMonths = signal<string[]>([]);
  readonly overviewSnapshot = signal<number | null>(null);
  readonly eventWindow = signal<EventWindowState>(createEmptyEventWindow());
  readonly resolvedEvents = signal<ReadonlyMap<string, Activity>>(new Map());
  readonly missingEventIds = signal<ReadonlySet<string>>(new Set());
  readonly detailError = signal<{ eventId: string; message: string } | null>(null);

  readonly totals = computed(() => buildTotals(this.overviewDays.value));
  readonly events = computed(() => this.eventWindow.value.events);
  readonly eventsHasMore = computed(() => this.eventWindow.value.nextCursor !== null);
  readonly eventsLoading = computed(() => this.eventWindow.value.loading);
  readonly eventsLoadingMore = computed(() => this.eventWindow.value.loadingMore);
  readonly eventsError = computed(() => this.eventWindow.value.error);
  readonly eventsById = computed(() =>
    buildEventsIndex(this.eventWindow.value.events, this.resolvedEvents.value),
  );

  private readonly api: CalendarApiDeps;
  private bridge: CalendarSessionBridge = defaultBridge;
  private accountId: string | null = null;
  private scopeGeneration = 0;
  private readonly monthLane = new RequestLane<string>();
  private readonly eventsLane = new RequestLane<string>();
  private readonly detailLane = new RequestLane<string>();
  private overviewTag: string | null = null;
  private eventsTag: string | null = null;
  private readonly seenCursors = new Set<string>();
  private readonly cachedWindows = new Map<string, CachedEventWindow>();
  private activeRoute: Route | null = null;

  constructor(api: CalendarApiDeps = defaultApi) {
    this.api = api;
  }

  connectSession(bridge: CalendarSessionBridge) {
    this.bridge = bridge;
  }

  getCacheSnapshot() {
    return {
      overviewTag: this.overviewTag,
      overviewMonth: this.overviewTag ? this.overviewMonth.peek() : null,
      overviewSnapshot: this.overviewSnapshot.peek(),
      eventsTag: this.eventsTag,
      eventsWindowKey: this.eventsTag ? this.eventWindow.peek().key : null,
      eventsById: this.eventsById.peek(),
    };
  }

  private abortEvents() {
    this.eventsLane.abort();
    const currentWin = this.eventWindow.peek();
    if (currentWin.loading && currentWin.snapshot === null) {
      this.eventWindow.value = createEmptyEventWindow();
    } else if (currentWin.loading || currentWin.loadingMore) {
      this.eventWindow.value = { ...currentWin, loading: false, loadingMore: false };
    }
  }

  abortPending = () => {
    this.monthLane.abort();
    this.abortEvents();
    this.detailLane.abort();
  };

  clearTags = () => {
    this.overviewTag = null;
    this.eventsTag = null;
    this.seenCursors.clear();
    this.cachedWindows.clear();
  };

  private cacheEventWindow(win: EventWindowState, etag: string | null) {
    if (!win.key || win.snapshot === null || win.loading || win.loadingMore || win.error !== null) {
      return;
    }
    this.cachedWindows.delete(win.key);
    this.cachedWindows.set(win.key, {
      window: win,
      etag,
      seenCursors: new Set(this.seenCursors),
    });
    while (this.cachedWindows.size > MAX_CACHED_EVENT_WINDOWS) {
      const oldest = this.cachedWindows.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.cachedWindows.delete(oldest);
    }
  }

  private findCachedWindow(target: EventWindow, snapshot: number): CachedEventWindow | null {
    const exact = this.cachedWindows.get(target.key);
    if (exact && exact.window.snapshot === snapshot) {
      this.cachedWindows.delete(target.key);
      this.cachedWindows.set(target.key, exact);
      return exact;
    }
    for (const entry of this.cachedWindows.values()) {
      const win = entry.window;
      if (
        win.snapshot === snapshot &&
        win.nextCursor === null &&
        win.from <= target.from &&
        win.to >= target.to
      ) {
        return {
          window: {
            key: target.key,
            from: target.from,
            to: target.to,
            events: win.events.filter((item) => item.date >= target.from && item.date <= target.to),
            nextCursor: null,
            snapshot,
            loading: false,
            loadingMore: false,
            error: null,
          },
          etag: null,
          seenCursors: new Set(),
        };
      }
    }
    return null;
  }

  private restoreCachedWindow(cached: CachedEventWindow) {
    this.eventsLane.abort();
    this.eventsTag = cached.etag;
    this.seenCursors.clear();
    for (const cursor of cached.seenCursors) {
      this.seenCursors.add(cursor);
    }
    this.eventWindow.value = cached.window;
  }

  reset = () => {
    this.scopeGeneration += 1;
    this.accountId = null;
    this.abortPending();
    this.clearTags();
    batch(() => {
      this.overviewMonth.value = null;
      this.overviewDays.value = [];
      this.availableMonths.value = [];
      this.overviewSnapshot.value = null;
      this.eventWindow.value = createEmptyEventWindow();
      this.resolvedEvents.value = new Map();
      this.missingEventIds.value = new Set();
      this.detailError.value = null;
    });
  };

  private commitOverview(
    month: string,
    data: CalendarOverview,
    etag: string | null,
    options: { preserveEventWindow?: boolean; clearSyncError?: boolean } = {},
  ) {
    const prevSnapshot = this.overviewSnapshot.peek();
    const snapshotChanged = prevSnapshot !== null && prevSnapshot !== data.snapshot;
    this.overviewTag = etag;
    batch(() => {
      if (options.clearSyncError) {
        this.bridge.setSyncError(null);
      }
      this.overviewMonth.value = month;
      this.overviewDays.value = data.days;
      this.availableMonths.value = data.months;
      this.overviewSnapshot.value = data.snapshot;
      if (snapshotChanged) {
        this.cachedWindows.clear();
        if (this.resolvedEvents.peek().size > 0) {
          this.resolvedEvents.value = new Map();
        }
        if (this.missingEventIds.peek().size > 0) {
          this.missingEventIds.value = new Set();
        }
        const currentWin = this.eventWindow.peek();
        if (
          !options.preserveEventWindow &&
          currentWin.key !== null &&
          currentWin.snapshot !== null &&
          currentWin.snapshot !== data.snapshot
        ) {
          this.eventsTag = null;
          this.seenCursors.clear();
          this.eventWindow.value = createEmptyEventWindow();
        }
      }
    });
  }

  applySessionLoad(commit: SessionCalendarCommit) {
    this.abortPending();
    this.scopeGeneration += 1;
    this.accountId = commit.accountId;
    this.detailError.value = null;
    const prevSnapshot = this.overviewSnapshot.peek();
    const nextSnapshot = commit.overviewResult.changed
      ? commit.overviewResult.data.snapshot
      : commit.switchedAccount
        ? null
        : prevSnapshot;
    const snapshotChanged =
      !commit.switchedAccount &&
      prevSnapshot !== null &&
      nextSnapshot !== null &&
      prevSnapshot !== nextSnapshot;
    const resetCachedItems = commit.switchedAccount || snapshotChanged;
    if (resetCachedItems) {
      this.cachedWindows.clear();
    }

    if (commit.overviewResult.changed) {
      this.overviewTag = commit.overviewResult.etag;
      this.overviewMonth.value = commit.overviewMonth;
      this.overviewDays.value = commit.overviewResult.data.days;
      this.availableMonths.value = commit.overviewResult.data.months;
      this.overviewSnapshot.value = commit.overviewResult.data.snapshot;
    } else if (commit.switchedAccount) {
      this.overviewTag = null;
      this.overviewMonth.value = null;
      this.overviewDays.value = [];
      this.availableMonths.value = [];
      this.overviewSnapshot.value = null;
    }

    const nextResolved = new Map<string, Activity>(
      resetCachedItems ? [] : this.resolvedEvents.peek(),
    );
    if (commit.resolvedEvent) {
      nextResolved.set(commit.resolvedEvent.id, commit.resolvedEvent);
    }
    this.resolvedEvents.value = nextResolved;

    const nextMissing = new Set<string>(resetCachedItems ? [] : this.missingEventIds.peek());
    if (commit.missingEventId) {
      nextMissing.add(commit.missingEventId);
    }
    this.missingEventIds.value = nextMissing;

    const currentWin = this.eventWindow.peek();
    if (commit.eventWindow && commit.eventWindowResult?.changed) {
      this.eventsTag = commit.eventWindowResult.etag;
      this.seenCursors.clear();
      const nextWindow: EventWindowState = {
        key: commit.eventWindow.key,
        from: commit.eventWindow.from,
        to: commit.eventWindow.to,
        events: commit.eventWindowResult.data.events,
        nextCursor: commit.eventWindowResult.data.nextCursor,
        snapshot: commit.eventWindowResult.data.snapshot,
        loading: false,
        loadingMore: false,
        error: null,
      };
      this.eventWindow.value = nextWindow;
      this.cacheEventWindow(nextWindow, commit.eventWindowResult.etag);
    } else if (
      commit.switchedAccount ||
      commit.redirectMonth ||
      (snapshotChanged && currentWin.snapshot !== null && currentWin.snapshot !== nextSnapshot)
    ) {
      this.eventsTag = null;
      this.seenCursors.clear();
      this.eventWindow.value = createEmptyEventWindow();
    }
  }

  private async loadMonth(month: string, accountId: string) {
    const scopeGen = this.scopeGeneration;
    const run = this.monthLane.start(month);
    const isCurrent = () =>
      run.isActive() && scopeGen === this.scopeGeneration && this.accountId === accountId;

    try {
      const result = await this.api.getCalendarOverview({
        month,
        expectedAccount: accountId,
        signal: run.signal,
      });
      if (!isCurrent() || !result.changed) {
        return;
      }
      this.commitOverview(month, result.data, result.etag, { clearSyncError: true });
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isUnauthorizedError(error) || isConflictError(error)) {
        this.bridge.reloadSession();
        return;
      }
      this.bridge.setSyncError('Could not load activities.');
    } finally {
      run.finish();
    }
  }

  private async reconcileOverview(
    visibleMonth: string,
    accountId: string,
    pageSnapshot: number,
    isCurrent: () => boolean,
    signal: AbortSignal,
  ): Promise<boolean> {
    const currentSnap = this.overviewSnapshot.peek();
    if (currentSnap === null || pageSnapshot === currentSnap) {
      return true;
    }
    const targetMonth = this.activeRoute ? visibleMonthForRoute(this.activeRoute) : visibleMonth;
    const fresh = await this.api.getCalendarOverview({
      month: targetMonth,
      expectedAccount: accountId,
      signal,
    });
    if (!isCurrent() || !fresh.changed) {
      return true;
    }
    const latestMonth = this.activeRoute ? visibleMonthForRoute(this.activeRoute) : targetMonth;
    if (latestMonth !== targetMonth) {
      return fresh.data.snapshot === pageSnapshot;
    }
    this.monthLane.abort();
    this.commitOverview(targetMonth, fresh.data, fresh.etag, { preserveEventWindow: true });
    return fresh.data.snapshot === pageSnapshot;
  }

  private async loadFirstEventsPage(win: EventWindow, visibleMonth: string, accountId: string) {
    const scopeGen = this.scopeGeneration;
    this.eventsTag = null;
    const run = this.eventsLane.start(win.key);
    const isCurrent = () =>
      run.isActive() && scopeGen === this.scopeGeneration && this.accountId === accountId;

    this.eventWindow.value = {
      key: win.key,
      from: win.from,
      to: win.to,
      events: [],
      nextCursor: null,
      snapshot: null,
      loading: true,
      loadingMore: false,
      error: null,
    };

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const result = await this.api.getEventsPage({
          from: win.from,
          to: win.to,
          expectedAccount: accountId,
          signal: run.signal,
        });
        if (!isCurrent() || !result.changed) {
          return;
        }
        const matched = await this.reconcileOverview(
          visibleMonth,
          accountId,
          result.data.snapshot,
          isCurrent,
          run.signal,
        );
        if (!isCurrent()) {
          return;
        }
        if (!matched && attempt === 0) {
          continue;
        }
        this.eventsTag = result.etag;
        this.seenCursors.clear();
        const nextWindow: EventWindowState = {
          key: win.key,
          from: win.from,
          to: win.to,
          events: result.data.events,
          nextCursor: result.data.nextCursor,
          snapshot: result.data.snapshot,
          loading: false,
          loadingMore: false,
          error: null,
        };
        this.eventWindow.value = nextWindow;
        this.cacheEventWindow(nextWindow, result.etag);
        return;
      }
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isUnauthorizedError(error) || isConflictError(error)) {
        this.bridge.reloadSession();
        return;
      }
      this.eventWindow.value = {
        ...this.eventWindow.peek(),
        loading: false,
        error: 'Could not load activities.',
      };
    } finally {
      run.finish();
    }
  }

  loadMoreEvents = async (accountId: string | null = this.accountId) => {
    if (this.bridge.isSessionBusy?.()) {
      return;
    }
    const win = this.eventWindow.peek();
    if (
      !accountId ||
      this.accountId !== accountId ||
      !win.key ||
      !win.nextCursor ||
      win.snapshot === null ||
      win.loading ||
      win.loadingMore
    ) {
      return;
    }
    const cursor = win.nextCursor;
    if (this.seenCursors.has(cursor)) {
      this.eventWindow.value = { ...win, nextCursor: null, error: 'Could not load activities.' };
      return;
    }

    const windowKey = win.key;
    const snapshot = win.snapshot;
    const scopeGen = this.scopeGeneration;
    const run = this.eventsLane.start(null);
    const isCurrent = () =>
      run.isActive() &&
      scopeGen === this.scopeGeneration &&
      this.accountId === accountId &&
      this.eventWindow.peek().key === windowKey;

    this.eventWindow.value = { ...win, loadingMore: true, error: null };

    try {
      const result = await this.api.getEventsPage({
        from: win.from,
        to: win.to,
        cursor,
        snapshot,
        expectedAccount: accountId,
        signal: run.signal,
      });
      if (!isCurrent() || !result.changed) {
        return;
      }
      if (result.data.snapshot !== snapshot) {
        this.clearTags();
        this.bridge.reloadSession();
        return;
      }
      const next = result.data.nextCursor;
      if (next !== null && (next === cursor || this.seenCursors.has(next))) {
        throw Error('Could not load activities.');
      }
      this.seenCursors.add(cursor);
      const currentWin = this.eventWindow.peek();
      const existing = new Set(currentWin.events.map((item) => item.id));
      const appended = result.data.events.filter((item) => !existing.has(item.id));
      const nextWindow: EventWindowState = {
        ...currentWin,
        events: [...currentWin.events, ...appended],
        nextCursor: next,
        loadingMore: false,
        error: null,
      };
      this.eventWindow.value = nextWindow;
      this.cacheEventWindow(nextWindow, this.eventsTag);
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isUnauthorizedError(error) || isConflictError(error)) {
        this.clearTags();
        this.bridge.reloadSession();
        return;
      }
      this.eventWindow.value = {
        ...this.eventWindow.peek(),
        loadingMore: false,
        error: 'Could not load activities.',
      };
    } finally {
      run.finish();
    }
  };

  private async loadMissingDetail(eventId: string, accountId: string) {
    const scopeGen = this.scopeGeneration;
    const run = this.detailLane.start(eventId);
    this.detailError.value = null;
    const isCurrent = () =>
      run.isActive() && scopeGen === this.scopeGeneration && this.accountId === accountId;

    try {
      const event = await this.api.getEventById({
        id: eventId,
        expectedAccount: accountId,
        signal: run.signal,
      });
      if (!isCurrent()) {
        return;
      }
      batch(() => {
        this.detailError.value = null;
        if (event) {
          const next = new Map(this.resolvedEvents.peek());
          next.set(event.id, event);
          this.resolvedEvents.value = next;
        } else {
          const next = new Set(this.missingEventIds.peek());
          next.add(eventId);
          this.missingEventIds.value = next;
        }
        this.bridge.onEventResolved();
      });
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isUnauthorizedError(error) || isConflictError(error)) {
        this.bridge.reloadSession();
        return;
      }
      this.detailError.value = { eventId, message: 'Could not load activities.' };
    } finally {
      run.finish();
    }
  }

  private syncEventWindow(route: Route, targetMonth: string, accountId: string) {
    const targetWindow = eventWindowForRoute(route);
    if (!targetWindow) {
      this.abortEvents();
      return;
    }
    const currentWin = this.eventWindow.peek();
    const currentSnap = this.overviewSnapshot.peek();
    const snapshotStale =
      currentSnap !== null && currentWin.snapshot !== null && currentWin.snapshot !== currentSnap;
    if (currentWin.key === targetWindow.key && !snapshotStale) {
      return;
    }
    const cached = currentSnap !== null ? this.findCachedWindow(targetWindow, currentSnap) : null;
    if (cached) {
      this.restoreCachedWindow(cached);
      return;
    }
    if (this.eventsLane.pending !== targetWindow.key) {
      void this.loadFirstEventsPage(targetWindow, targetMonth, accountId);
    }
  }

  syncRoute = (route: Route, accountId: string | null = this.accountId) => {
    this.activeRoute = route;
    if (!accountId || this.accountId !== accountId || this.bridge.isSessionBusy?.()) {
      return;
    }
    const targetMonth = visibleMonthForRoute(route);
    if (this.overviewMonth.peek() === targetMonth) {
      this.monthLane.abort();
    } else if (this.monthLane.pending !== targetMonth) {
      void this.loadMonth(targetMonth, accountId);
    }

    this.syncEventWindow(route, targetMonth, accountId);

    const missingId = route.screen === 'event' && !route.event ? (route.eventId ?? null) : null;
    const currentDetailError = this.detailError.peek();
    if (!missingId) {
      this.detailLane.abort();
      if (currentDetailError !== null) {
        this.detailError.value = null;
      }
    } else {
      if (currentDetailError !== null && currentDetailError.eventId !== missingId) {
        this.detailError.value = null;
      }
      if (
        !this.missingEventIds.peek().has(missingId) &&
        !this.eventsById.peek().has(missingId) &&
        this.detailLane.pending !== missingId &&
        this.detailError.peek()?.eventId !== missingId
      ) {
        void this.loadMissingDetail(missingId, accountId);
      }
    }
  };

  retryDetail = () => {
    const accountId = this.accountId;
    const failed = this.detailError.peek();
    if (!accountId || !failed || this.bridge.isSessionBusy?.()) {
      return;
    }
    void this.loadMissingDetail(failed.eventId, accountId);
  };

  retryEvents = () => {
    const accountId = this.accountId;
    if (!accountId || this.bridge.isSessionBusy?.()) {
      return;
    }
    const currentWin = this.eventWindow.peek();
    if (currentWin.events.length > 0 && currentWin.nextCursor !== null) {
      void this.loadMoreEvents(accountId);
      return;
    }
    const route = this.activeRoute;
    const targetWindow = route ? eventWindowForRoute(route) : null;
    if (route && targetWindow) {
      void this.loadFirstEventsPage(targetWindow, visibleMonthForRoute(route), accountId);
    }
  };
}

export function createCalendarStore(api?: CalendarApiDeps): CalendarStore {
  return new CalendarStore(api);
}
