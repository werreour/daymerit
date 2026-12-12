import { sessionStore } from '../stores/index.js';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { isValidTimeZone } from '../../shared/time-zone.js';
import { type Profile } from '../api/account.js';
import { deleteConnection, listConnections, type Connection } from '../api/connections.js';
import { getLocale, t } from '../i18n/register.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import * as styles from './SettingsMcpSection.styles.js';

export interface SettingsMcpSectionProps {
  profile: Profile | null;
  onError: (error: unknown) => void;
  onClearError?: (() => void) | undefined;
  onHasConnectionsChange?: ((accountId: string, hasAny: boolean) => void) | undefined;
}

function appendUniqueConnections(
  current: readonly Connection[],
  incoming: readonly Connection[],
): Connection[] {
  const seen = new Set(current.map((item) => item.id));
  const appended = incoming.filter((item) => !seen.has(item.id));
  return [...current, ...appended];
}

function formatConnectionMeta(connection: Connection, timeZone: string | null | undefined): string {
  const scopes = new Set(connection.scope.trim().split(/\s+/).filter(Boolean));
  const access = scopes.has('calendar:write') ? t('Read and write') : t('Read only');
  if (!connection.created_at) {
    return access;
  }
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const created = new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: tz,
  }).format(new Date(connection.created_at * 1000));
  return `${access} · ${created}`;
}

interface ConnectionsRefs {
  controller: AbortController | null;
  generation: number;
  seenCursors: Set<string>;
  pendingDeletes: Set<string>;
  connectionIds: Set<string>;
  accountId: string | undefined;
}

interface ConnectionsSetters {
  setConnections: (update: Connection[] | ((current: Connection[]) => Connection[])) => void;
  setNextCursor: (cursor: string | null) => void;
  setLoading: (value: boolean) => void;
  setLoadingMore: (value: boolean) => void;
  setDisconnectingIds: (ids: ReadonlySet<string>) => void;
  onError: (error: unknown) => void;
  onHasConnectionsChange?: ((accountId: string, hasAny: boolean) => void) | undefined;
}

function abortConnectionsLoad(refs: ConnectionsRefs) {
  refs.generation += 1;
  refs.controller?.abort();
  refs.controller = null;
}

async function loadConnectionsPage(
  accountId: string,
  cursor: string | undefined,
  lifetime: ReturnType<typeof useAbortLifetime>,
  refs: ConnectionsRefs,
  setters: ConnectionsSetters,
) {
  abortConnectionsLoad(refs);
  const controller = new AbortController();
  const gen = refs.generation;
  refs.controller = controller;
  const signal = AbortSignal.any([lifetime.getSignal(), controller.signal]);
  if (signal.aborted) {
    return;
  }
  const isCurrent = () =>
    !signal.aborted && refs.generation === gen && refs.accountId === accountId;
  if (cursor === undefined) {
    refs.seenCursors.clear();
    setters.setLoading(true);
    setters.setLoadingMore(false);
  } else {
    setters.setLoadingMore(true);
  }
  try {
    await sessionStore.runProfileOperation(accountId, signal, async (signal) => {
      const page = await listConnections({ expectedAccount: accountId, cursor, signal });
      if (signal.aborted || !isCurrent()) {
        return;
      }
      if (
        cursor !== undefined &&
        page.nextCursor !== null &&
        (page.nextCursor === cursor || refs.seenCursors.has(page.nextCursor))
      ) {
        throw Error('Could not process the request.');
      }
      if (cursor !== undefined) {
        refs.seenCursors.add(cursor);
        for (const item of page.connections) {
          refs.connectionIds.add(item.id);
        }
        setters.setConnections((current) => appendUniqueConnections(current, page.connections));
      } else {
        refs.connectionIds = new Set(page.connections.map((item) => item.id));
        setters.setConnections(page.connections);
        setters.onHasConnectionsChange?.(accountId, page.connections.length > 0);
      }
      setters.setNextCursor(page.nextCursor);
    });
  } catch (error) {
    if (isCurrent() && !isAbortError(error)) {
      setters.onError(error);
    }
  } finally {
    if (refs.controller === controller) {
      refs.controller = null;
    }
    if (isCurrent()) {
      setters.setLoading(false);
      setters.setLoadingMore(false);
    }
  }
}

async function disconnectConnection(
  id: string,
  accountId: string,
  nextCursor: string | null,
  lifetime: ReturnType<typeof useAbortLifetime>,
  refs: ConnectionsRefs,
  setters: ConnectionsSetters,
) {
  const signal = lifetime.getSignal();
  if (signal.aborted || refs.pendingDeletes.has(id)) {
    return;
  }
  refs.pendingDeletes.add(id);
  setters.setDisconnectingIds(new Set(refs.pendingDeletes));
  abortConnectionsLoad(refs);
  setters.setLoading(false);
  setters.setLoadingMore(false);
  try {
    await deleteConnection({ id, expectedAccount: accountId, signal });
    if (signal.aborted || refs.accountId !== accountId) {
      return;
    }
    refs.connectionIds.delete(id);
    const remainingCount = refs.connectionIds.size;
    setters.setConnections((current) => current.filter((item) => item.id !== id));
    if (remainingCount === 0 && nextCursor !== null) {
      await loadConnectionsPage(accountId, undefined, lifetime, refs, setters);
    } else if (remainingCount === 0) {
      // A disconnect may be cancelled by an account switch. Never delay account
      // detection on that network operation. Serialize only its derived flag.
      await sessionStore.runProfileOperation(accountId, signal, async () => {
        setters.onHasConnectionsChange?.(accountId, false);
      });
    }
  } catch (error) {
    if (!signal.aborted && !isAbortError(error) && refs.accountId === accountId) {
      setters.onError(error);
    }
  } finally {
    refs.pendingDeletes.delete(id);
    if (!signal.aborted && refs.accountId === accountId) {
      setters.setDisconnectingIds(new Set(refs.pendingDeletes));
    }
  }
}

function useConnectionsList(
  open: boolean,
  profile: Profile | null,
  onError: (error: unknown) => void,
  onHasConnectionsChange?: (accountId: string, hasAny: boolean) => void,
) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [disconnectingIds, setDisconnectingIds] = useState<ReadonlySet<string>>(() => new Set());
  const active = open && Boolean(profile);
  const lifetime = useAbortLifetime(active);
  const accountId = profile?.id;
  const refs = useRef<ConnectionsRefs>({
    controller: null,
    generation: 0,
    seenCursors: new Set(),
    pendingDeletes: new Set(),
    connectionIds: new Set(),
    accountId,
  });
  refs.current.accountId = accountId;

  const setters = useCallback(
    (): ConnectionsSetters => ({
      setConnections,
      setNextCursor,
      setLoading,
      setLoadingMore,
      setDisconnectingIds,
      onError,
      onHasConnectionsChange,
    }),
    [onError, onHasConnectionsChange],
  );

  useEffect(() => {
    const currentRefs = refs.current;
    if (!active || !accountId) {
      abortConnectionsLoad(currentRefs);
      currentRefs.seenCursors.clear();
      currentRefs.pendingDeletes.clear();
      currentRefs.connectionIds.clear();
      setLoading(false);
      setLoadingMore(false);
      setDisconnectingIds(new Set());
      return undefined;
    }
    currentRefs.connectionIds.clear();
    setConnections([]);
    setNextCursor(null);
    void loadConnectionsPage(accountId, undefined, lifetime, currentRefs, setters());
    return () => {
      abortConnectionsLoad(currentRefs);
    };
  }, [active, accountId, lifetime, setters]);

  const loadMore = () => {
    const currentRefs = refs.current;
    if (!active || !accountId || !nextCursor || loading || loadingMore) {
      return Promise.resolve();
    }
    if (currentRefs.pendingDeletes.size > 0) {
      return Promise.resolve();
    }
    if (currentRefs.seenCursors.has(nextCursor)) {
      setNextCursor(null);
      onError(Error('Could not process the request.'));
      return Promise.resolve();
    }
    return loadConnectionsPage(accountId, nextCursor, lifetime, currentRefs, setters());
  };

  const disconnect = (id: string) =>
    accountId
      ? disconnectConnection(id, accountId, nextCursor, lifetime, refs.current, setters())
      : Promise.resolve();

  return {
    connections,
    hasMore: nextCursor !== null,
    loading,
    loadingMore,
    disconnectingIds,
    loadMore,
    disconnect,
  };
}

export function SettingsMcpSection({
  profile,
  onError,
  onClearError,
  onHasConnectionsChange,
}: SettingsMcpSectionProps) {
  const { connections, hasMore, loading, loadingMore, disconnectingIds, loadMore, disconnect } =
    useConnectionsList(true, profile, onError, onHasConnectionsChange);

  return (
    <section id="mcp-settings" class={styles.embeddedSection} hidden={!profile}>
      <h3>{t('Connected apps')}</h3>
      <ul id="connection-list" class={styles.tokenList}>
        {!connections.length ? (
          <li class={styles.emptyConnections}>{t('No apps connected yet.')}</li>
        ) : (
          connections.map((connection) => (
            <li key={connection.id} data-connection-id={connection.id}>
              <div class={styles.connectionInfo}>
                <span>{connection.name}</span>
                <small>{formatConnectionMeta(connection, profile?.time_zone)}</small>
              </div>
              <button
                type="button"
                disabled={disconnectingIds.has(connection.id)}
                onClick={() => {
                  onClearError?.();
                  void disconnect(connection.id);
                }}
              >
                {t('Disconnect')}
              </button>
            </li>
          ))
        )}
      </ul>
      {hasMore && (
        <button
          type="button"
          id="load-more-connections"
          class={styles.loadMoreButton}
          disabled={loading || loadingMore || disconnectingIds.size > 0}
          aria-busy={loadingMore ? 'true' : undefined}
          onClick={() => {
            onClearError?.();
            void loadMore();
          }}
        >
          {t('Load more')}
        </button>
      )}
    </section>
  );
}
