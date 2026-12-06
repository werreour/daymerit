import DOMPurify from 'dompurify';
import { marked } from 'marked';

export function markdownBlock(source: string, className = '') {
  const block = document.createElement('div');
  block.className = 'markdown ' + className;
  const clean = DOMPurify.sanitize(marked.parse(source, { gfm: true, async: false }), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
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
    ],
    ALLOWED_ATTR: ['href', 'title', 'start'],
  });
  if (clean) block.append(clean);
  return block;
}
