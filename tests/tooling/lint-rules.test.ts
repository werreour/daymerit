import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, test } from 'vitest';

// Exercise the real config without type services: these are syntax-only policies.
const eslint = new ESLint({ overrideConfig: [tseslint.configs.disableTypeChecked] });

async function violations(code: string, filePath = 'src/server/core/clock.ts') {
  const results = await eslint.lintText(code, { filePath });
  assert.equal(results.length, 1);
  return results[0]!.messages.map((message) => message.ruleId);
}

describe('source policies enforced in ESLint', () => {
  test('allows translated catalog text but rejects translated identifiers everywhere', async () => {
    const letter = '\u0410';
    const code = `export const label = '${letter}';`;
    assert.ok((await violations(code)).includes('source/english-text'));
    const catalog = 'src/client/i18n/register.ts';
    assert.equal((await violations(code, catalog)).includes('source/english-text'), false);
    assert.ok((await violations(`export const ${letter} = 1;`, catalog)).includes('id-match'));
  });

  test('allows Hono types, rejects aliased router imports, and confines new routers', async () => {
    const code = "import { Hono as Router } from 'hono'; export const app = new Router();";
    assert.ok((await violations(code)).includes('no-restricted-imports'));
    assert.equal(
      (await violations(code, 'src/server/routes.ts')).includes('no-restricted-imports'),
      false,
    );
    const typed = "import type { Hono } from 'hono'; export type Router = Hono;";
    assert.equal((await violations(typed)).includes('no-restricted-imports'), false);
    const inline = 'declare const Hono: new () => object; export const app = new Hono();';
    assert.ok((await violations(inline)).includes('no-restricted-syntax'));
  });

  test('preserves the await-in-condition restriction in server overrides', async () => {
    const code =
      'export async function example() { if (await Promise.resolve(true)) { return 1; } return 0; }';
    assert.ok((await violations(code)).includes('no-restricted-syntax'));
  });
});
