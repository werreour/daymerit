import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getLanguage, t } from '../i18n/register.js';
import { agents, assistantIds, type AssistantId } from './agents.js';
import { AssistantTab, AssistantTabIndicator, TabList } from './AssistantTabs.styles.js';

export interface AssistantTabsProps {
  selectedId: AssistantId;
  onSelect: (id: AssistantId) => void;
}

function nextTabId<K extends string>(ids: readonly K[], current: K, key: string) {
  switch (key) {
    case 'Home':
      return ids[0];
    case 'End':
      return ids.at(-1);
    case 'ArrowLeft':
      return ids.at(ids.indexOf(current) - 1);
    case 'ArrowRight':
      return ids[(ids.indexOf(current) + 1) % ids.length];
  }
}

function useTabIndicator<K extends string>(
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

interface GuideTabsProps<K extends string> {
  ids: readonly K[];
  selectedId: K;
  label: string;
  labelFor: (id: K) => string;
  prefix: string;
  panel: string;
  tabClass?: string;
  onSelect: (id: K) => void;
}

export function GuideTabs<K extends string>({
  ids,
  selectedId,
  label,
  labelFor,
  prefix,
  panel,
  tabClass,
  onSelect,
}: GuideTabsProps<K>) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<K, HTMLButtonElement | null>>>({});
  const pendingFocusRef = useRef<{ id: K; preventScroll: boolean } | null>(null);
  const language = getLanguage();
  const indicator = useTabIndicator(listRef, tabRefs, ids, selectedId, language);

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
    <TabList ref={listRef} role="tablist" aria-label={label} style={indicatorStyle}>
      <AssistantTabIndicator aria-hidden="true" />
      {ids.map((key) => {
        const selected = key === selectedId;
        return (
          <AssistantTab
            key={key}
            ref={(node) => {
              tabRefs.current[key] = node;
            }}
            type="button"
            id={`${prefix}-tab-${key}`}
            class={tabClass}
            role="tab"
            aria-selected={selected ? 'true' : 'false'}
            aria-controls={panel}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (selected) {
                return;
              }
              pendingFocusRef.current = { id: key, preventScroll: true };
              onSelect(key);
            }}
            onKeyDown={(event) => {
              const next = nextTabId(ids, key, event.key);
              if (!next) {
                return;
              }
              event.preventDefault();
              if (next === selectedId) {
                return;
              }
              pendingFocusRef.current = { id: next, preventScroll: false };
              onSelect(next);
            }}
          >
            {labelFor(key)}
          </AssistantTab>
        );
      })}
    </TabList>
  );
}

export function AssistantTabs({ selectedId, onSelect }: AssistantTabsProps) {
  return (
    <GuideTabs
      ids={assistantIds}
      selectedId={selectedId}
      label={t('Choose your assistant')}
      labelFor={(id) => {
        const agent = agents[id];
        return agent.translateName ? t(agent.name) : agent.name;
      }}
      prefix="assistant"
      panel="assistant-steps"
      onSelect={onSelect}
    />
  );
}
