import { renderMermaidSVG } from 'beautiful-mermaid';
import { visit } from 'unist-util-visit';

// Keep Mermaid fences readable on GitHub and ship only static images on Pages.
export function remarkMermaid() {
  return (tree, file) => {
    visit(tree, 'code', (node, index, parent) => {
      if (node.lang !== 'mermaid') {
        return;
      }
      const alt = node.value.match(/^\s*%%\s+(.+)$/m)?.[1] ?? node.value;
      const svg = renderMermaidSVG(node.value, {
        bg: 'light-dark(#fafbf8, #191f1b)',
        fg: 'light-dark(#1d2722, #edf4e5)',
        muted: 'light-dark(#416526, #bddd91)',
        line: 'light-dark(#607066, #a5bba2)',
        border: 'light-dark(#9da99f, #677669)',
      })
        // Use the reader's theme and local fonts inside the standalone SVG.
        .replace('<style>', '<style>:root { color-scheme: light dark; }')
        .replaceAll(/^\s*@import .*$/gm, '');
      if (svg.includes('viewBox="0 0 0 0"')) {
        file.fail('Mermaid produced an empty diagram.', node);
      }
      // Some unsupported ER cardinalities are silently skipped by the renderer.
      if (node.value.startsWith('erDiagram')) {
        const links = node.value.match(/^\s*\w+\s+[|o}{]+(?:--|\.\.)/gm) ?? [];
        const rendered = svg.match(/class="er-relationship"/g) ?? [];
        if (links.length !== rendered.length) {
          file.fail('Mermaid dropped a relationship. Try placing the parent table first.', node);
        }
      }
      const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
      parent.children[index] = {
        type: 'paragraph',
        children: [],
        data: {
          hName: 'figure',
          hProperties: { className: ['mermaid'], tabIndex: 0 },
          hChildren: [{ type: 'element', tagName: 'img', properties: { src, alt }, children: [] }],
        },
      };
    });
  };
}
