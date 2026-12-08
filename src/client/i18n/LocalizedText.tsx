import { Fragment, type ComponentChildren } from 'preact';
import { t } from './index.js';

const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

export type LocalizedSlots = Readonly<Record<string, ComponentChildren>>;

export interface LocalizedTextProps {
  message: string;
  slots: LocalizedSlots;
  translate?: ((key: string) => string) | undefined;
}

// Replace named placeholders in a single pass with native Preact children (no HTML parsing).
export function formatLocalizedText(template: string, slots: LocalizedSlots): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  let lastIndex = 0;

  for (const match of template.matchAll(PLACEHOLDER_PATTERN)) {
    const start = match.index;
    const name = match[1];
    if (start > lastIndex) {
      nodes.push(template.slice(lastIndex, start));
    }
    if (name && Object.hasOwn(slots, name)) {
      nodes.push(<Fragment key={`${name}-${start}`}>{slots[name]}</Fragment>);
    } else {
      nodes.push(match[0]);
    }
    lastIndex = start + match[0].length;
  }

  if (lastIndex < template.length) {
    nodes.push(template.slice(lastIndex));
  }

  return nodes;
}

export function LocalizedText({ message, slots, translate = t }: LocalizedTextProps) {
  return <>{formatLocalizedText(translate(message), slots)}</>;
}
