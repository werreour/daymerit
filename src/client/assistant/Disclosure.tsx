import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { reducedMotion } from './agents.js';

export interface DisclosureProps {
  className: string;
  contentClassName: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  summary: ComponentChildren;
  children: ComponentChildren;
}

export function Disclosure({
  className,
  contentClassName,
  open,
  onToggle,
  summary,
  children,
}: DisclosureProps) {
  const [renderedOpen, setRenderedOpen] = useState(open);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<Animation | null>(null);
  const previousOpenRef = useRef(open);

  useEffect(() => () => animationRef.current?.cancel(), []);

  useLayoutEffect(() => {
    if (previousOpenRef.current === open) {
      return;
    }
    previousOpenRef.current = open;
    const details = detailsRef.current;
    const summaryEl = summaryRef.current;
    const contentEl = contentRef.current;
    if (!details || !summaryEl || !contentEl) {
      setRenderedOpen(open);
      return;
    }

    const from = details.getBoundingClientRect().height;
    animationRef.current?.cancel();
    animationRef.current = null;
    if (reducedMotion()) {
      details.open = open;
      details.style.removeProperty('height');
      setRenderedOpen(open);
      return;
    }

    // Keep the content rendered until the closing animation has finished.
    details.open = true;
    if (open) {
      setRenderedOpen(true);
    }
    const border = details.getBoundingClientRect().height - details.clientHeight;
    const to =
      summaryEl.getBoundingClientRect().height +
      (open ? contentEl.getBoundingClientRect().height : 0) +
      border;
    const animation = details.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 220,
      easing: 'cubic-bezier(.22,1,.36,1)',
    });
    animationRef.current = animation;
    void animation.finished
      .then(() => {
        if (animationRef.current !== animation) {
          return;
        }
        details.open = open;
        animationRef.current = null;
        setRenderedOpen(open);
      })
      .catch(() => {});
  }, [open]);

  return (
    <details ref={detailsRef} class={className} open={renderedOpen}>
      <summary
        ref={summaryRef}
        aria-expanded={open ? 'true' : 'false'}
        onClick={(event) => {
          event.preventDefault();
          onToggle(!open);
        }}
      >
        {summary}
      </summary>
      <div ref={contentRef} class={contentClassName}>
        {children}
      </div>
    </details>
  );
}
