import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { visit } from 'unist-util-visit';

const docsRoot = fileURLToPath(new URL('../../docs', import.meta.url));

// Keep .md links usable on GitHub; resolve them to site routes only during rendering.
export function remarkDocLinks() {
  return (tree, file) => {
    visit(tree, 'link', (node) => {
      const match = node.url.match(/^(?![a-z]+:|\/)([^?#]+)\.md([?#].*)?$/i);
      if (!match) {
        return;
      }
      const target = relative(docsRoot, resolve(dirname(file.path), `${match[1]}.md`));
      if (target === '..' || target.startsWith(`..${sep}`) || isAbsolute(target)) {
        throw new Error(`Documentation link escapes docs/: ${node.url}`);
      }
      const route = target
        .split(sep)
        .join('/')
        .replace(/(?:^|\/)index\.md$/i, (match) => (match.startsWith('/') ? '/' : ''))
        .replace(/\.md$/i, '/');
      node.url = `/${route}${match[2] || ''}`;
    });
  };
}
