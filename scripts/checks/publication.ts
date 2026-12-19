import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const MAX_SCAN_BYTES = 16_000_000;
const reviewedMedia = new Map([
  [
    'chatgpt-bc22655f0beccf25.mp4',
    'bc22655f0beccf2557b678659799c8f1f9d902580bc82f4d1466e8d79b71de74',
  ],
  [
    'claude-bddc7cb5399d50dc.mp4',
    'bddc7cb5399d50dc2a72cbb33ec388e932ae3b8c5b9937f67dc73a6b10741a95',
  ],
  ['grok-db3eba968a42e652.mp4', 'db3eba968a42e65214f25efba3b3b8b6fc055cadff80e6f2125dd5959dbc85c7'],
  [
    'siri-ios-bd92259d3fa0b5bc.mp4',
    'bd92259d3fa0b5bc225877f53684d5a9cfea411dcdf73819e8cec95596981b79',
  ],
]);
const FORBIDDEN_PATH =
  /(^|\/)(?:\.env(?:\..*)?|\.dev\.vars.*|\.production\.env|\.production-token|\.playwright-cli|\.playwright-mcp|playwright-report|test-results|\.DS_Store|[^/]+\.(?:log|tsbuildinfo)|\.local-api-token|\.local-password-pepper|\.local-webhook-secret|\.telegram-auth-.*|node_modules|dist|vendor|\.wrangler|\.playwright|output|tutorial-videos|\.private-backups)(?:\/|$)/;
const ALLOWED_EXAMPLES = new Set(['.env.example', '.env.production.example']);
const SECRET_PATTERNS = [
  /\b[MNO][\w-]{22,28}\.[\w-]{6}\.[\w-]{27,50}/,
  /\bEAA[A-Za-z0-9]{60,}/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{70,}\b/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bre_[A-Za-z0-9_]{20,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/,
  /\bxai-[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{32,}\b/,
];
const LOCAL_ENV_FILES = ['.env', '.env.production', '.production.env', '.dev.vars'];
const LOCAL_SECRET_FILES = [
  '.production-token',
  '.local-api-token',
  '.local-password-pepper',
  '.local-webhook-secret',
];

function isForbiddenPath(filePath: string): boolean {
  return FORBIDDEN_PATH.test(filePath) && !ALLOWED_EXAMPLES.has(filePath);
}

// Compare known private values without printing them or loading them into the process environment.
async function collectKnownSecrets(): Promise<string[]> {
  const secrets: string[] = [];
  for (const envFile of LOCAL_ENV_FILES) {
    if (!existsSync(envFile)) {
      continue;
    }
    const values = parseEnv(await readFile(envFile, 'utf8'));
    for (const [name, value] of Object.entries(values)) {
      if (
        value &&
        value.length >= 16 &&
        !/^(replace-|change-me)/i.test(value) &&
        /(?:TOKEN|SECRET|API_KEY|PEPPER)$/.test(name)
      ) {
        secrets.push(value);
      }
    }
  }
  for (const secretFile of LOCAL_SECRET_FILES) {
    if (existsSync(secretFile)) {
      const value = (await readFile(secretFile, 'utf8')).trim();
      if (value.length >= 16 && !/^(replace-|change-me)/i.test(value)) {
        secrets.push(value);
      }
    }
  }
  return secrets;
}

function containsSecret(contents: string, knownSecrets: readonly string[]): boolean {
  return (
    SECRET_PATTERNS.some((pattern) => pattern.test(contents)) ||
    knownSecrets.some((secret) => contents.includes(secret))
  );
}

function listPublishablePaths(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
  })
    .split('\0')
    .filter((filePath) => filePath && existsSync(filePath));
}

function listBuiltBrowserAssets(): string[] {
  return [
    'dist',
    'output/build/site',
    'output/build/stats',
    'output/release/server',
    'output/release/dist/previous',
    'output/release/site/worker.mjs',
    'output/release/stats/worker.mjs',
    'docs-site/dist',
  ]
    .filter((directory) => existsSync(directory))
    .flatMap((directory) =>
      statSync(directory).isFile()
        ? [directory]
        : readdirSync(directory, { recursive: true, encoding: 'utf8' }).map((entry) =>
            join(directory, entry),
          ),
    )
    .filter((filePath) => statSync(filePath).isFile());
}

function printable(path: string, secrets: readonly string[]) {
  return containsSecret(path, secrets) ? '[redacted]' : JSON.stringify(path);
}
async function scanFiles(paths: readonly string[], known: readonly string[], built = false) {
  let problems = 0;
  const inventory = createHash('sha256');
  for (const path of paths) {
    const label = printable(path, known);
    if (!built && isForbiddenPath(path)) {
      console.error(`Private/generated path would be published: ${label}`);
      problems++;
      continue;
    }
    const stats = lstatSync(path);
    if (!stats.isFile() || stats.size > MAX_SCAN_BYTES) {
      console.error(`Review unsupported or oversized file: ${label}`);
      problems++;
      continue;
    }
    const bytes = await readFile(path);
    const digest = createHash('sha256').update(bytes).digest('hex');
    inventory.update(JSON.stringify([path, digest]));
    const text = bytes.toString('utf8');
    if (containsSecret(path, known) || containsSecret(text, known)) {
      console.error(`Possible secret in ${label}`);
      problems++;
    }
    if (path.endsWith('.mp4')) {
      const media =
        /^(?:public|dist|output\/release\/dist\/previous)\/connect-media\/([^/]+)$/.exec(path)?.[1];
      if (!media || reviewedMedia.get(media) !== digest) {
        console.error(`Unreviewed walkthrough or missing LFS content: ${label}`);
        problems++;
      }
    }
    if (
      built &&
      path.endsWith('.html') &&
      /<script\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/|cloudflareinsights|data-cf-beacon/i.test(
        text,
      )
    ) {
      console.error(`Unexpected external browser script: ${label}`);
      problems++;
    }
  }
  if (built) {
    console.log(`Generated asset inventory (SHA-256): ${inventory.digest('hex')}`);
  }
  return problems;
}

interface HistoryBlob {
  oid: string;
  path: string;
  size: number;
}

function collectHistoryPaths(
  commits: readonly string[],
  known: readonly string[],
): {
  paths: Map<string, string>;
  problems: number;
} {
  const paths = new Map<string, string>();
  let problems = 0;
  for (const commit of commits) {
    const entries = execFileSync('git', ['ls-tree', '-r', '-z', commit], {
      encoding: 'utf8',
      maxBuffer: 16_000_000,
    })
      .split('\0')
      .filter(Boolean);
    for (const entry of entries) {
      const separator = entry.indexOf('\t');
      const [, type, oid] = entry.slice(0, separator).split(' ');
      const filePath = entry.slice(separator + 1);
      if (isForbiddenPath(filePath) || containsSecret(filePath, known)) {
        console.error(`Private path in history: ${printable(filePath, known)}`);
        problems += 1;
      }
      if (oid && type === 'blob' && !paths.has(oid)) {
        paths.set(oid, filePath);
      }
    }
  }
  return { paths, problems };
}

function historyBlobs(paths: Map<string, string>): HistoryBlob[] {
  if (paths.size === 0) {
    return [];
  }
  const metadata = execFileSync(
    'git',
    ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
    {
      input: `${[...paths.keys()].join('\n')}\n`,
      encoding: 'utf8',
      maxBuffer: 16_000_000,
    },
  );
  return metadata
    .trim()
    .split('\n')
    .map((line) => {
      const [oid, type, rawSize] = line.split(' ');
      const size = Number(rawSize);
      const path = oid ? paths.get(oid) : undefined;
      if (!oid || !path || type !== 'blob' || !Number.isSafeInteger(size) || size < 0) {
        throw Error('Git returned invalid publication scan metadata.');
      }
      return { oid, path, size };
    });
}

// Keep each batch below 33 MB even for repositories with a large history.
function scanBlobBatch(blobs: readonly HistoryBlob[], knownSecrets: readonly string[]): number {
  const output = execFileSync('git', ['cat-file', '--batch'], {
    input: `${blobs.map((blob) => blob.oid).join('\n')}\n`,
    maxBuffer: 2 * (MAX_SCAN_BYTES + 128),
  });
  let offset = 0;
  let problems = 0;
  for (const blob of blobs) {
    const newline = output.indexOf(10, offset);
    const header = output.subarray(offset, newline).toString('utf8');
    if (newline < 0 || header !== `${blob.oid} blob ${blob.size}`) {
      throw Error('Git returned invalid publication scan content.');
    }
    offset = newline + 1;
    const end = offset + blob.size;
    if (output[end] !== 10) {
      throw Error('Git returned truncated publication scan content.');
    }
    if (containsSecret(output.subarray(offset, end).toString('utf8'), knownSecrets)) {
      console.error(`Possible secret in history:${printable(blob.path, knownSecrets)}`);
      problems += 1;
    }
    offset = end + 1;
  }
  if (offset !== output.length) {
    throw Error('Git returned unexpected publication scan content.');
  }
  return problems;
}

function scanGitHistory(knownSecrets: readonly string[]): {
  commits: number;
  problems: number;
} {
  const commits = execFileSync('git', ['rev-list', '--all'], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean);
  const history = collectHistoryPaths(commits, knownSecrets);
  const messages = execFileSync('git', ['log', '--all', '--format=%B%x00'], {
    encoding: 'utf8',
    maxBuffer: 16_000_000,
  });
  const tags = execFileSync(
    'git',
    ['for-each-ref', '--format=%(refname)%00%(contents:subject)%00%(contents:body)%00'],
    { encoding: 'utf8', maxBuffer: 16_000_000 },
  );
  if (containsSecret(messages, knownSecrets) || containsSecret(tags, knownSecrets)) {
    console.error('Possible secret in a commit message or tag.');
    history.problems++;
  }
  const blobs = historyBlobs(history.paths);
  const eligible = blobs.filter((blob) => blob.size <= MAX_SCAN_BYTES);
  let problems = history.problems;
  if (eligible.length !== blobs.length) {
    console.error('Oversized historical file requires manual review.');
    problems++;
  }
  let batch: HistoryBlob[] = [];
  let bytes = 0;
  for (const blob of eligible) {
    if (bytes + blob.size > MAX_SCAN_BYTES || batch.length >= 128) {
      problems += scanBlobBatch(batch, knownSecrets);
      batch = [];
      bytes = 0;
    }
    batch.push(blob);
    bytes += blob.size;
  }
  if (batch.length) {
    problems += scanBlobBatch(batch, knownSecrets);
  }
  return { commits: commits.length, problems };
}

if (
  execFileSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' }).trim() !==
  'false'
) {
  throw Error('A complete Git history is required for publication scanning.');
}
const authors = execFileSync('git', ['log', '--all', '--format=%ae%n%ce'], { encoding: 'utf8' })
  .split('\n')
  .filter(
    (email) =>
      email.includes('@') && !email.includes('noreply.github.com') && !email.endsWith('.invalid'),
  );
const knownSecrets = [...new Set([...(await collectKnownSecrets()), ...authors])];
const paths = listPublishablePaths();
// Generated browser files are excluded from Git, but they are public on deployment.
const browserAssets = listBuiltBrowserAssets();
// Check published Git objects too; never print matching contents or secrets.
const history = scanGitHistory(knownSecrets);
const totalProblems =
  (await scanFiles(paths, knownSecrets)) +
  (await scanFiles(browserAssets, knownSecrets, true)) +
  history.problems;

if (totalProblems > 0) {
  process.exitCode = 1;
} else {
  console.log(
    `Publication scan passed for ${paths.length} paths, ${browserAssets.length} generated assets and ${history.commits} commits. Pattern scanning does not replace manual review.`,
  );
}
