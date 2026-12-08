import { cx } from '@linaria/core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isValidTimeZone } from '../../shared/time-zone.js';
import { type Profile } from '../api/account.js';
import { deleteConnection, listConnections, type Connection } from '../api/connections.js';
import { getLocale, t } from '../i18n/register.js';
import { icon } from '../ui/controls.styles.js';
import { isAbortError, useAbortLifetime } from '../ui/useAbortLifetime.js';
import { settingsSection } from './SettingsDialog.styles.js';
import * as styles from './SettingsMcpSection.styles.js';

export interface SettingsMcpSectionProps {
  profile: Profile | null;
  open: boolean;
  onError: (error: unknown) => void;
  onOpenGuide: () => void;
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
  accountId: string | undefined;
}

interface ConnectionsSetters {
  setConnections: (update: Connection[] | ((current: Connection[]) => Connection[])) => void;
  setNextCursor: (cursor: string | null) => void;
  setLoading: (value: boolean) => void;
  setLoadingMore: (value: boolean) => void;
  setDisconnectingIds: (ids: ReadonlySet<string>) => void;
  onError: (error: unknown) => void;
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
    const page = await listConnections({ expectedAccount: accountId, cursor, signal });
    if (!isCurrent()) {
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
      setters.setConnections((current) => appendUniqueConnections(current, page.connections));
    } else {
      setters.setConnections(page.connections);
    }
    setters.setNextCursor(page.nextCursor);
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
    let remainingCount = 0;
    setters.setConnections((current) => {
      const next = current.filter((item) => item.id !== id);
      remainingCount = next.length;
      return next;
    });
    if (remainingCount === 0 && nextCursor !== null) {
      await loadConnectionsPage(accountId, undefined, lifetime, refs, setters);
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
    }),
    [onError],
  );

  useEffect(() => {
    const currentRefs = refs.current;
    if (!active || !accountId) {
      abortConnectionsLoad(currentRefs);
      currentRefs.seenCursors.clear();
      currentRefs.pendingDeletes.clear();
      setLoading(false);
      setLoadingMore(false);
      setDisconnectingIds(new Set());
      return undefined;
    }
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

function ConnectionUrlDetails({ open, endpoint }: { open: boolean; endpoint: string }) {
  const openLifetime = useAbortLifetime(open);
  const [copied, setCopied] = useState(false);
  const endpointRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const wasOpenRef = useRef(false);

  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open && !wasOpen) {
      setCopied(false);
      if (detailsRef.current) {
        detailsRef.current.open = false;
      }
    }
  }, [open]);

  const copyEndpoint = async () => {
    const signal = openLifetime.getSignal();
    if (signal.aborted) {
      return;
    }
    try {
      await navigator.clipboard.writeText(endpoint);
      if (!signal.aborted) {
        setCopied(true);
      }
    } catch {
      if (!signal.aborted) {
        endpointRef.current?.select();
      }
    }
  };

  return (
    <details ref={detailsRef} class={styles.settingsAddress}>
      <summary>
        <svg class={icon} aria-hidden="true">
          <use href="#icon-down" />
        </svg>
        <span>{t('Connection URL')}</span>
      </summary>
      <div class={styles.connectionUrl}>
        <input
          ref={endpointRef}
          id="mcp-endpoint"
          readOnly
          aria-label={t('Connection URL')}
          value={endpoint}
        />
        <button
          type="button"
          id="copy-endpoint"
          onClick={() => {
            void copyEndpoint();
          }}
        >
          {t(copied ? 'Copied' : 'Copy')}
        </button>
      </div>
    </details>
  );
}

export function SettingsMcpSection({
  profile,
  open,
  onError,
  onOpenGuide,
}: SettingsMcpSectionProps) {
  const { connections, hasMore, loading, loadingMore, disconnectingIds, loadMore, disconnect } =
    useConnectionsList(open, profile, onError);
  const endpoint = `${location.origin}/mcp`;

  return (
    <section
      id="mcp-settings"
      class={cx(settingsSection, styles.mcpSettingsSection)}
      hidden={!profile}
    >
      <h3>{t('AI connections')}</h3>
      <a
        id="connection-guide-link"
        href="/connect.html"
        class={styles.settingsConnect}
        onClick={(event) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          onOpenGuide();
        }}
      >
        {t('Connect your assistant')}
      </a>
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
            void loadMore();
          }}
        >
          {t('Load more')}
        </button>
      )}
      <ConnectionUrlDetails open={open} endpoint={endpoint} />
    </section>
  );
}
