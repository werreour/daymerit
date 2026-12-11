import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getLanguage, t } from '../i18n/register.js';
import { agents, assistantIds, type AssistantId } from './agents.js';
import * as styles from './AssistantTabs.styles.js';

export interface AssistantTabsProps {
  selectedId: AssistantId;
  onSelect?: ((id: string) => void) | undefined;
}

const orderedIds = assistantIds as AssistantId[];

function nextTabId(currentKey: AssistantId, keyName: string): AssistantId | null {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(keyName)) {
    return null;
  }
  const count = orderedIds.length;
  if (keyName === 'Home') {
    return orderedIds[0] ?? 'chatgpt';
  }
  if (keyName === 'End') {
    return orderedIds[count - 1] ?? 'chatgpt';
  }
  const step = keyName === 'ArrowRight' ? 1 : count - 1;
  return orderedIds[(orderedIds.indexOf(currentKey) + step) % count] ?? 'chatgpt';
}

export function useTabIndicator<K extends string>(
  listRef: { current: HTMLDivElement | null },
  tabRefs: { current: Partial<Record<K, HTMLButtonElement | null>> },
  ids: readonly K[],
  selectedId: K,
  language: string,
) {
  const [indicator, setIndicator] = useState<{ x: number; width: number } | null>(null);

  const measureIndicator = useCallback(() => {
    const activeTab = tabRefs.current[selectedId];
    if (!activeTab) {
      return;
    }
    const next = { x: activeTab.offsetLeft, width: activeTab.offsetWidth };
    setIndicator((prev) => (prev && prev.x === next.x && prev.width === next.width ? prev : next));
  }, [selectedId, tabRefs]);

  useLayoutEffect(() => {
    measureIndicator();
  }, [language, measureIndicator, selectedId]);

  useEffect(() => {
    const list = listRef.current;
    let disposed = false;
    let observer: ResizeObserver | undefined;
    if (list && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => {
        measureIndicator();
      });
      observer.observe(list);
      for (const id of ids) {
        const button = tabRefs.current[id];
        if (button) {
          observer.observe(button);
        }
      }
    }
    if ('fonts' in document) {
      void document.fonts.ready.then(() => {
        if (!disposed) {
          measureIndicator();
        }
      });
    }
    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, [ids, language, listRef, measureIndicator, tabRefs]);

  return indicator;
}

export function AssistantTabs({ selectedId, onSelect }: AssistantTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<AssistantId, HTMLButtonElement | null>>>({});
  const pendingFocusRef = useRef<{ id: AssistantId; preventScroll: boolean } | null>(null);
  const language = getLanguage();
  const indicator = useTabIndicator(listRef, tabRefs, orderedIds, selectedId, language);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || pending.id !== selectedId) {
      return;
    }
    pendingFocusRef.current = null;
    const target = tabRefs.current[selectedId];
    target?.focus(pending.preventScroll ? { preventScroll: true } : undefined);
  }, [selectedId]);

  const indicatorStyle = indicator
    ? { '--indicator-x': `${indicator.x}px`, '--indicator-width': `${indicator.width}px` }
    : undefined;

  return (
    <div
      ref={listRef}
      class={styles.assistantTabs}
      role="tablist"
      aria-label={t('Choose your assistant')}
      style={indicatorStyle}
    >
      <span class={styles.assistantTabIndicator} aria-hidden="true" />
      {orderedIds.map((key) => {
        const selected = key === selectedId;
        const agent = agents[key];
        const label = agent.translateName ? t(agent.name) : agent.name;
        return (
          <button
            key={key}
            ref={(node) => {
              tabRefs.current[key] = node;
            }}
            type="button"
            id={`assistant-tab-${key}`}
            class={styles.assistantTab}
            role="tab"
            aria-selected={selected ? 'true' : 'false'}
            aria-controls="assistant-steps"
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (selected) {
                return;
              }
              pendingFocusRef.current = { id: key, preventScroll: true };
              onSelect?.(key);
            }}
            onKeyDown={(event) => {
              const next = nextTabId(key, event.key);
              if (!next) {
                return;
              }
              event.preventDefault();
              if (next === selectedId) {
                return;
              }
              pendingFocusRef.current = { id: next, preventScroll: false };
              onSelect?.(next);
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
