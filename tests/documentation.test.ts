import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'vitest';

const markdownFiles = [
  'README.md',
  'AGENTS.md',
  ...readdirSync('docs', { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join('docs', name)),
];

describe('documentation source references', () => {
  test('source links point to real maintained files', () => {
    const missing: string[] = [];
    let references = 0;
    for (const file of markdownFiles) {
      const markdown = readFileSync(file, 'utf8');
      for (const match of markdown.matchAll(
        /https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\/main\/([^\s)#]+)/g,
      )) {
        references += 1;
        const path = decodeURIComponent(match[1]!);
        if (!existsSync(path)) {
          missing.push(`${file}: ${path}`);
        }
      }
    }
    assert.ok(references > 0, 'Expected source references to be checked');
    assert.deepEqual(missing, []);
  });

  test('all documentation pages appear in the sidebar', () => {
    const config = readFileSync('docs-site/astro.config.mjs', 'utf8');
    for (const file of markdownFiles.filter((name) => name.startsWith('docs/'))) {
      const slug = file.slice(5, -3);
      assert.ok(config.includes(`slug: '${slug}'`), `Missing sidebar page: ${file}`);
    }
  });

  test('agent prompt and self-hosting guide do not provide the upstream database ID as a target', () => {
    const config = readFileSync('wrangler.jsonc', 'utf8');
    const upstreamId = config.match(/"database_id":\s*"([^"]+)"/)?.[1];
    assert.ok(upstreamId);
    const files = [
      'README.md',
      ...markdownFiles.filter((path) => path.startsWith('docs/self-hosting/')),
    ];
    for (const file of files) {
      assert.equal(readFileSync(file, 'utf8').includes(upstreamId), false, file);
    }
  });
});
