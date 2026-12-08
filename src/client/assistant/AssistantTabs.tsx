import { useLayoutEffect, useRef } from 'preact/hooks';
import { t } from '../i18n/register.js';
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

export function AssistantTabs({ selectedId, onSelect }: AssistantTabsProps) {
  const tabRefs = useRef<Partial<Record<AssistantId, HTMLButtonElement | null>>>({});
  const pendingFocusRef = useRef<{ id: AssistantId; preventScroll: boolean } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || pending.id !== selectedId) {
      return;
    }
    pendingFocusRef.current = null;
    const target = tabRefs.current[selectedId];
    target?.focus(pending.preventScroll ? { preventScroll: true } : undefined);
  }, [selectedId]);

  return (
    <div
      class={styles.assistantTabs}
      role="tablist"
      aria-label={t('Choose your assistant')}
      style={{ '--tab-index': String(orderedIds.indexOf(selectedId)) }}
    >
      <span class={styles.assistantTabIndicator} aria-hidden="true" />
      {orderedIds.map((key) => {
        const selected = key === selectedId;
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
            {agents[key].name}
          </button>
        );
      })}
    </div>
  );
}
