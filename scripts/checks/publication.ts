import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const MAX_SCAN_BYTES = 2_000_000;
const FORBIDDEN_PATH =
  /(^|\/)(?:\.env(?:\..*)?|\.dev\.vars.*|\.production-token|\.local-api-token|\.local-password-pepper|\.local-webhook-secret|\.telegram-auth-.*|node_modules|dist|vendor|\.wrangler|\.playwright|output|tutorial-videos|\.private-backups)(?:\/|$)/;
const ALLOWED_EXAMPLES = new Set(['.env.example', '.env.production.example']);
const SECRET_PATTERNS = [
  /\bre_[A-Za-z0-9_]{20,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/,
  /\bxai-[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{32,}\b/,
];
const LOCAL_ENV_FILES = ['.env', '.env.production', '.dev.vars'];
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
  return ['dist', 'docs-site/dist']
    .filter((directory) => existsSync(directory))
    .flatMap((directory) =>
      readdirSync(directory, { recursive: true, encoding: 'utf8' }).map((entry) =>
        join(directory, entry),
      ),
    )
    .filter(
      (filePath) =>
        /\.(?:html|js|css|json|webmanifest|svg)$/.test(filePath) && statSync(filePath).isFile(),
    );
}

async function scanWorkingTree(
  paths: readonly string[],
  knownSecrets: readonly string[],
): Promise<number> {
  let problems = 0;
  for (const filePath of paths) {
    if (isForbiddenPath(filePath)) {
      console.error(`Private/generated path would be published: ${JSON.stringify(filePath)}`);
      problems += 1;
      continue;
    }
    const stats = statSync(filePath);
    if (!stats.isFile()) {
      continue;
    }
    if (stats.size > MAX_SCAN_BYTES) {
      console.warn(`Publication file over 2 MB excluded: ${JSON.stringify(filePath)}`);
      continue;
    }
    const contents = await readFile(filePath, 'utf8');
    if (containsSecret(contents, knownSecrets)) {
      console.error(`Possible secret in ${JSON.stringify(filePath)}`);
      problems += 1;
    }
  }
  return problems;
}

async function scanBuiltAssets(
  assets: readonly string[],
  knownSecrets: readonly string[],
): Promise<number> {
  let problems = 0;
  for (const assetPath of assets) {
    const contents = await readFile(assetPath, 'utf8');
    if (containsSecret(contents, knownSecrets)) {
      console.error(`Possible secret in ${JSON.stringify(assetPath)}`);
      problems += 1;
    }
  }
  return problems;
}

interface HistoryBlob {
  oid: string;
  path: string;
  size: number;
}

function collectHistoryPaths(commits: readonly string[]): {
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
      if (isForbiddenPath(filePath)) {
        console.error(`Private path in history: ${JSON.stringify(filePath)}`);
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
    maxBuffer: 16 * (MAX_SCAN_BYTES + 128),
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
      console.error(`Possible secret in history:${JSON.stringify(blob.path)}`);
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
  skippedLargeBlobs: number;
} {
  const commits = execFileSync('git', ['rev-list', '--all'], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean);
  const history = collectHistoryPaths(commits);
  const blobs = historyBlobs(history.paths);
  const eligible = blobs.filter((blob) => blob.size <= MAX_SCAN_BYTES);
  let problems = history.problems;
  for (let index = 0; index < eligible.length; index += 16) {
    problems += scanBlobBatch(eligible.slice(index, index + 16), knownSecrets);
  }
  return { commits: commits.length, problems, skippedLargeBlobs: blobs.length - eligible.length };
}

const knownSecrets = await collectKnownSecrets();
const paths = listPublishablePaths();
// Generated browser files are excluded from Git, but they are public on deployment.
const browserAssets = listBuiltBrowserAssets();
// Check published Git objects too; never print matching contents or secrets.
const history = scanGitHistory(knownSecrets);
const totalProblems =
  (await scanWorkingTree(paths, knownSecrets)) +
  (await scanBuiltAssets(browserAssets, knownSecrets)) +
  history.problems;

if (totalProblems > 0) {
  process.exitCode = 1;
} else {
  console.log(
    `Publication scan passed for ${paths.length} paths, ${browserAssets.length} browser assets and ${history.commits} commits (${history.skippedLargeBlobs} history blobs over 2 MB excluded). Pattern scanning does not replace manual review.`,
  );
}
