import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'vitest';

const markdownFiles = [
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  ...readdirSync('docs', { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join('docs', name)),
];

describe('documentation source references', () => {
  test('source links point to real maintained files', async () => {
    const missing: string[] = [];
    let references = 0;
    for (const file of markdownFiles) {
      const markdown = await readFile(file, 'utf8');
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

  test('all documentation pages appear in the sidebar', async () => {
    const config = await readFile('docs-site/astro.config.mjs', 'utf8');
    for (const file of markdownFiles.filter((name) => name.startsWith('docs/'))) {
      const slug = file.slice(5, -3);
      assert.ok(config.includes(`slug: '${slug}'`), `Missing sidebar page: ${file}`);
    }
  });

  test('tracked Wrangler configuration contains only local resources', async () => {
    const config = await readFile('wrangler.jsonc', 'utf8');
    assert.match(config, /"database_id":\s*"00000000-0000-0000-0000-000000000000"/);
    assert.match(config, /"pattern":\s*"local\.invalid"/);
  });

  test('bot architecture, limits, and security docs stay aligned on 36-day 200-event find_events cap and reflection scope', async () => {
    const telegramDoc = await readFile('docs/architecture/telegram-and-ai.md', 'utf8');
    const limitsDoc = await readFile('docs/reference/limits.md', 'utf8');
    const securityDoc = await readFile('docs/operations/security-model.md', 'utf8');

    assert.match(
      telegramDoc,
      /up to `200` when both `from` and `to` are provided and span at most `36` inclusive days/,
    );
    assert.match(telegramDoc, /record-grounded reflections/i);
    assert.match(telegramDoc, /48,000 bytes/);
    assert.match(telegramDoc, /per-day `\{ date, count, points \}` rollups/);
    assert.match(telegramDoc, /totalPoints/);

    assert.match(
      limitsDoc,
      /`48,000` UTF-8 bytes; default `20` matches \(up to `200` when `from` and `to` span `<= 36` inclusive days/,
    );
    assert.match(limitsDoc, /older `find_events` pages `> 25` events roll up per day/);

    assert.match(
      securityDoc,
      /up to `200` only when both `from` and `to` span at most `36` inclusive days/,
    );
    assert.match(securityDoc, /record-grounded reflections/i);
    assert.match(securityDoc, /training or study plans\/programs/i);
  });
});
