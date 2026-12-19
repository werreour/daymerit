import { t } from '../i18n/register.js';
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

function selectText(node: HTMLElement | null) {
  if (node instanceof HTMLInputElement) {
    node.select();
  } else if (node) {
    window.getSelection()?.selectAllChildren(node);
  }
}

// A slow clipboard write must never select or mark a replacement token or tab.
function useCopyText(value: string | null, scope?: string, feedbackMs?: number) {
  const [copied, setCopied] = useState(false);
  const generation = useRef<symbol | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    setCopied(false);
    return () => {
      generation.current = null;
      window.clearTimeout(timer.current);
    };
  }, [value, scope]);
  async function copy(fallback: RefObject<HTMLElement | null>) {
    if (!value) {
      return;
    }
    const attempt = Symbol();
    generation.current = attempt;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      if (generation.current === attempt) {
        setCopied(false);
        selectText(fallback.current);
      }
      return;
    }
    if (generation.current === attempt) {
      setCopied(true);
      if (feedbackMs) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), feedbackMs);
      }
    }
  }
  return { copied, copy };
}

interface CopyProps {
  text: string;
  fallbackRef: RefObject<HTMLElement | null>;
  scope?: string | undefined;
  feedbackMs?: number;
  label?: string;
  id?: string;
  className?: string;
}
export function CopyButton({
  text,
  fallbackRef,
  scope,
  feedbackMs,
  label,
  id,
  className,
}: CopyProps) {
  const { copied, copy } = useCopyText(text, scope, feedbackMs);
  return (
    <button
      type="button"
      class={className}
      id={id}
      aria-label={label ? t('Copy: {label}', { label }) : undefined}
      onClick={() => void copy(fallbackRef)}
    >
      {copied ? t('Copied') : t('Copy')}
    </button>
  );
}
