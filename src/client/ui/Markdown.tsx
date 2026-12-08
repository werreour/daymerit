import { cx } from '@linaria/core';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { markdown } from './Markdown.styles.js';

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];
const ALLOWED_ATTR = ['href', 'title', 'start'];

function secureLink(link: Element) {
  try {
    const destination = new URL(link.getAttribute('href') || '', location.href);
    if (
      !['https:', 'mailto:'].includes(destination.protocol) &&
      destination.origin !== location.origin
    ) {
      link.removeAttribute('href');
      return;
    }
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  } catch {
    link.removeAttribute('href');
  }
}

export interface MarkdownProps {
  source: string;
  className?: string | undefined;
}

export function Markdown({ source, className }: MarkdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const clean = DOMPurify.sanitize(marked.parse(source, { gfm: true, async: false }), {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS,
      ALLOWED_ATTR,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    });
    if (!clean) {
      container.replaceChildren();
      return;
    }
    for (const link of clean.querySelectorAll('a[href]')) {
      secureLink(link);
    }
    container.replaceChildren(clean);
  }, [source]);

  return <div ref={containerRef} class={cx(markdown, 'markdown', className)} />;
}
