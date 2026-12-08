import { dirname, relative, resolve, sep } from 'node:path';
import { visit } from 'unist-util-visit';

const docsRoot = resolve('../docs');

// Keep .md links usable on GitHub; resolve them to site routes only during rendering.
export function remarkDocLinks() {
  return (tree, file) => {
    visit(tree, 'link', (node) => {
      const match = node.url.match(/^(?![a-z]+:|\/)([^?#]+)\.md([?#].*)?$/i);
      if (!match) {
        return;
      }
      const target = relative(docsRoot, resolve(dirname(file.path), `${match[1]}.md`));
      if (target.startsWith('..')) {
        throw new Error(`Documentation link escapes docs/: ${node.url}`);
      }
      const route = target
        .split(sep)
        .join('/')
        .replace(/(?:^|\/)index\.md$/, '')
        .replace(/\.md$/, '/');
      node.url = `/${route}${match[2] || ''}`;
    });
  };
}
