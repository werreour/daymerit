import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { afterEach, describe, test } from 'vitest';

const scanner = resolve('scripts/checks/publication.ts');
const directories: string[] = [];

function repository(): string {
  const directory = mkdtempSync(join(tmpdir(), 'daymerit-publication-'));
  directories.push(directory);
  git(directory, 'init', '-q', '-b', 'main');
  writeFileSync(join(directory, '.gitignore'), '.env\ndist/\n');
  return directory;
}

function git(directory: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
    cwd: directory,
    stdio: 'pipe',
  });
}

function commit(directory: string): void {
  git(directory, 'add', '-A');
  git(
    directory,
    '-c',
    'user.name=Daymerit Tests',
    '-c',
    'user.email=tests@example.invalid',
    'commit',
    '-qm',
    'Fixture',
  );
}

function scan(directory: string, script = scanner) {
  const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), script], {
    cwd: directory,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', NODE_NO_WARNINGS: '1' },
    timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('publication checks in isolated Git repositories', () => {
  test('accepts a clean repository without commits and allowed env examples', () => {
    const directory = repository();
    writeFileSync(join(directory, '.env.example'), 'CUSTOM_SECRET=replace-this-placeholder');
    const result = scan(directory);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /0 commits/);
  });

  test('finds dotenv multiline secrets in ignored browser assets without printing values', () => {
    const directory = repository();
    const secret = 'a synthetic multiline\nsecret containing # punctuation';
    writeFileSync(join(directory, '.env'), `CUSTOM_SECRET="${secret}"\n`);
    mkdirSync(join(directory, 'dist'));
    writeFileSync(join(directory, 'dist/app.js'), `/* ${secret} */`);
    const result = scan(directory);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Possible secret in "dist/);
    assert.equal(result.output.includes(secret), false);
    assert.equal(result.output.includes('synthetic multiline'), false);
  });

  test('finds secrets in ignored documentation output without printing values', () => {
    const directory = repository();
    const secret = 'synthetic-docs-secret-for-scanner-regression';
    writeFileSync(join(directory, '.env'), `CUSTOM_SECRET=${secret}`);
    mkdirSync(join(directory, 'docs-site/dist'), { recursive: true });
    writeFileSync(join(directory, 'docs-site/dist/index.html'), `<p>${secret}</p>`);
    const result = scan(directory);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Possible secret in "docs-site/);
    assert.equal(result.output.includes(secret), false);
  });

  test('does not classify example placeholders as private credentials', () => {
    const directory = repository();
    const placeholder = 'replace-with-at-least-32-random-characters';
    writeFileSync(join(directory, '.env'), `CUSTOM_SECRET=${placeholder}`);
    writeFileSync(join(directory, '.env.example'), `CUSTOM_SECRET=${placeholder}`);
    const result = scan(directory);
    assert.equal(result.status, 0, result.output);
  });

  test('the local bot rejects placeholder credentials before calling Telegram', () => {
    const script = pathToFileURL(resolve('scripts/dev/telegram.ts')).href;
    const placeholder = 'replace-with-at-least-32-random-characters';
    const replacements = [
      { TELEGRAM_WEBHOOK_SECRET: placeholder },
      { TELEGRAM_BOT_TOKEN: placeholder },
      { TELEGRAM_BOT_USERNAME: placeholder },
      { TELEGRAM_BOT_USERNAME: `@${placeholder}` },
    ];
    for (const replacement of replacements) {
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          import.meta.resolve('tsx'),
          '--input-type=module',
          '--eval',
          `globalThis.fetch = () => { throw Error('Unexpected network request'); }; await import(${JSON.stringify(script)});`,
        ],
        {
          encoding: 'utf8',
          timeout: 15_000,
          env: {
            PATH: process.env.PATH ?? '',
            TELEGRAM_BOT_TOKEN: 'test-token',
            TELEGRAM_BOT_USERNAME: 'TestBot',
            TELEGRAM_WEBHOOK_SECRET: 'synthetic-webhook-secret-for-isolated-tests',
            ...replacement,
          },
        },
      );
      assert.equal(result.error, undefined);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Replace example credentials/);
      assert.equal(result.stderr.includes('Unexpected network request'), false);
      assert.equal(result.stderr.includes('replace-with-at-least-32-random-characters'), false);
    }
  });

  test('rejects private untracked paths', () => {
    const directory = repository();
    writeFileSync(join(directory, '.local-password-pepper'), 'not-a-real-credential');
    const result = scan(directory);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Private\/generated path would be published/);
  });

  test('finds deleted private paths containing tabs and quotes in history', () => {
    const directory = repository();
    mkdirSync(join(directory, '.private-backups'));
    const filename = join(directory, '.private-backups', 'with\ta"quote.txt');
    writeFileSync(filename, 'ordinary fixture');
    commit(directory);
    rmSync(filename);
    commit(directory);
    const result = scan(directory);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Private path in history/);
    assert.match(result.output, /with\\ta\\"quote/);
  });

  test('finds a removed token in history and redacts its contents', () => {
    const directory = repository();
    const token = `re_${'FAKE'.repeat(7)}`;
    writeFileSync(join(directory, 'previous.txt'), token);
    commit(directory);
    writeFileSync(join(directory, 'previous.txt'), 'clean');
    commit(directory);
    const result = scan(directory);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Possible secret in history/);
    assert.equal(result.output.includes(token), false);
  });

  test('rejects shallow checkouts, private production paths, and synthetic tag and commit secrets', () => {
    const directory = repository();
    writeFileSync(join(directory, '.production.env'), 'test');
    commit(directory);
    const secret = `xai-${'fake'.repeat(10)}`;
    git(
      directory,
      '-c',
      'user.name=Tests',
      '-c',
      'user.email=tests@example.invalid',
      'commit',
      '--allow-empty',
      '-qm',
      secret,
    );
    git(
      directory,
      '-c',
      'user.name=Tests',
      '-c',
      'user.email=tests@example.invalid',
      'tag',
      '-a',
      'tag',
      '-m',
      secret,
    );
    const findings = scan(directory);
    assert.equal(findings.status, 1);
    assert.match(findings.output, /Private path in history/);
    assert.match(findings.output, /commit message or tag/);
    assert.ok(!findings.output.includes(secret));
    const shallow = join(directory, 'shallow');
    git(directory, 'clone', '-q', '--depth=1', pathToFileURL(directory).href, shallow);
    assert.match(scan(shallow).output, /complete Git history/);
  });
  test('includes XML, Pagefind, the public sites and packaged Worker and rejects unreviewed media', () => {
    const directory = repository();
    const secret = `github_pat_${'fake'.repeat(20)}`;
    for (const name of [
      'docs-site/dist/sitemap.xml',
      'docs-site/dist/pagefind/data.pf_index',
      'output/build/stats/stats.js',
      'output/build/site/landing.js',
      'output/release/server/worker.mjs',
    ]) {
      mkdirSync(join(directory, name, '..'), { recursive: true });
      writeFileSync(join(directory, name), secret);
    }
    writeFileSync(join(directory, '.gitignore'), 'output/\ndist/\n');
    writeFileSync(join(directory, 'unknown.mp4'), 'unreviewed');
    const result = scan(directory);
    assert.equal(result.status, 1);
    assert.equal(result.output.match(/Possible secret/g)?.length, 5);
    assert.ok(!result.output.includes(secret));
    assert.match(result.output, /Unreviewed walkthrough/);
  });
  test('checks binary blobs past the old 2 MB cutoff', () => {
    const directory = repository();
    writeFileSync(join(directory, 'binary.bin'), Buffer.alloc(1_900_000, 0xff));
    writeFileSync(join(directory, 'large.bin'), Buffer.alloc(2_000_001, 0xff));
    commit(directory);
    const result = scan(directory);
    assert.equal(result.status, 0, result.output);
    const token = `ghp_${'FAKE'.repeat(10)}`;
    writeFileSync(
      join(directory, 'large.bin'),
      Buffer.concat([Buffer.alloc(2_000_001, 0xff), Buffer.from(token)]),
    );
    const failed = scan(directory);
    assert.equal(failed.status, 1);
    assert.ok(!failed.output.includes(token));
  });
});

function sourceFixture(files: Record<string, string>): string {
  const directory = repository();
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        allowImportingTsExtensions: true,
        noEmit: true,
      },
      include: ['src/**/*'],
    }),
  );
  for (const [name, content] of Object.entries(files)) {
    const path = join(directory, name);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  return directory;
}

describe('architecture checks use the project TypeScript resolver', () => {
  const checker = resolve('scripts/checks/architecture.ts');

  test('rejects extensionless cross-layer imports and runtime imports of JSX modules', () => {
    const fixtures: Record<string, string>[] = [
      {
        'src/server/integrations/telegram/client.ts': "import '../../models/users';",
        'src/server/models/users.ts': 'export const value = 1;',
      },
      {
        'src/server/models/users.ts': "import '../integrations/resend';",
        'src/server/integrations/resend.ts': 'export const value = 1;',
      },
      {
        'src/server/i18n/bot.ts': "import '../models/users';",
        'src/server/models/users.ts': 'export const value = 1;',
      },
      {
        'package.json': JSON.stringify({
          imports: {
            '#prompts': {
              types: './src/server/prompts.d.ts',
              default: './output/worker-prompts.js',
            },
          },
        }),
        'src/client/app.ts': "import { prompts } from '#prompts';",
        'src/server/prompts.d.ts': 'export declare const prompts: object;',
      },
      {
        'src/client/app.ts': "import '../server/core/crypto';",
        'src/server/core/crypto.ts': 'export const value = 1;',
      },
      {
        'src/server/http/page.ts': "import '../models/orm/schema.jsx';",
        'src/server/models/orm/schema.tsx': 'export const value = 1;',
      },
    ];
    for (const files of fixtures) {
      const result = scan(sourceFixture(files), checker);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /cannot (import|depend on)/);
    }
  });

  test('keeps provider calls inside clients and permits internal routing', () => {
    const allowed = {
      'src/server/integrations/http.ts': 'fetcher(url, options)',
      'src/server/http/page.ts': 'env.ASSETS.fetch(request); app.fetch(request);',
      'src/stats/server/cloudflare.ts': 'providerRequest(fetch, url, options);',
      'src/client/app.ts': 'fetch("/api");',
    };
    const valid = scan(sourceFixture(allowed), checker);
    assert.equal(valid.status, 0, valid.output);
    const invalid = scan(
      sourceFixture({
        ...allowed,
        'src/server/use-cases/bot/raw.ts': 'globalThis.fetch(url);',
        'src/stats/server/routes.ts': '(env.analyticsFetch ?? fetch)(url);',
        'src/server/http/webhook.ts': 'fetcher(url);',
        'src/site/worker.ts': 'fetch(url);',
        'src/server/http/custom.ts': '(custom || fetch)(url);',
        'src/server/http/choice.ts': '(custom ? custom : fetch)(url);',
      }),
      checker,
    );
    assert.equal(invalid.status, 1, invalid.output);
    for (const file of [
      'raw.ts',
      'routes.ts',
      'webhook.ts',
      'worker.ts',
      'custom.ts',
      'choice.ts',
    ]) {
      assert.ok(invalid.output.includes(`${file} must call external providers`), invalid.output);
    }
  });

  test('finds runtime cycles through directory index modules', () => {
    const directory = sourceFixture({
      'src/shared/a.ts': "import './folder';",
      'src/shared/folder/index.ts': "import '../a.js';",
    });
    const result = scan(directory, checker);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Runtime import cycle/);
  });

  test('allows type-only server edges and supported CSS imports', () => {
    const directory = sourceFixture({
      'src/server/core/types.ts':
        "import type { Thing } from '../models/orm/schema'; export type Box = Thing;",
      'src/server/models/orm/schema.ts': 'export type Thing = string;',
      'src/client/theme.ts': "import './tokens.css';",
    });
    const result = scan(directory, checker);
    assert.equal(result.status, 0, result.output);
  });

  test('rejects unresolved relative code imports instead of silently skipping them', () => {
    const directory = sourceFixture({ 'src/client/app.ts': "import './missing';" });
    const result = scan(directory, checker);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /unresolved module/);
  });
});
