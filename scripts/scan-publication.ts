import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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
function collectKnownSecrets(): string[] {
  const secrets: string[] = [];
  for (const envFile of LOCAL_ENV_FILES) {
    if (!existsSync(envFile)) {
      continue;
    }
    for (const line of readFileSync(envFile, 'utf8').split('\n')) {
      const match = line.match(/^([A-Z_]*(?:TOKEN|SECRET|API_KEY|PEPPER))\s*=\s*(.*)$/);
      const value = match?.[2]?.trim().replace(/^['"]|['"]$/g, '') ?? '';
      if (value.length >= 16) {
        secrets.push(value);
      }
    }
  }
  for (const secretFile of LOCAL_SECRET_FILES) {
    if (existsSync(secretFile)) {
      const value = readFileSync(secretFile, 'utf8').trim();
      if (value.length >= 16) {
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
  if (!existsSync('dist')) {
    return [];
  }
  return readdirSync('dist', { recursive: true, encoding: 'utf8' })
    .map((entry) => join('dist', entry))
    .filter(
      (filePath) =>
        /\.(?:html|js|css|json|webmanifest|svg)$/.test(filePath) && statSync(filePath).isFile(),
    );
}

function scanWorkingTree(paths: readonly string[], knownSecrets: readonly string[]): number {
  let problems = 0;
  for (const filePath of paths) {
    if (isForbiddenPath(filePath)) {
      console.error(`Private/generated path would be published: ${filePath}`);
      problems += 1;
      continue;
    }
    const stats = statSync(filePath);
    if (stats.isFile() && stats.size < MAX_SCAN_BYTES) {
      if (containsSecret(readFileSync(filePath, 'utf8'), knownSecrets)) {
        console.error(`Possible secret in ${filePath}`);
        problems += 1;
      }
    }
  }
  return problems;
}

function scanBuiltAssets(assets: readonly string[], knownSecrets: readonly string[]): number {
  let problems = 0;
  for (const assetPath of assets) {
    if (containsSecret(readFileSync(assetPath, 'utf8'), knownSecrets)) {
      console.error(`Possible secret in ${assetPath}`);
      problems += 1;
    }
  }
  return problems;
}

function scanCommitEntries(
  commit: string,
  scannedBlobs: Set<string>,
  knownSecrets: readonly string[],
): { problems: number; skippedLargeBlobs: number } {
  let problems = 0;
  let skippedLargeBlobs = 0;
  const entries = execFileSync(
    'git',
    ['ls-tree', '-r', '--format=%(objectname)%x09%(path)', commit],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .filter(Boolean);

  for (const entry of entries) {
    const separator = entry.indexOf('\t');
    const blob = entry.slice(0, separator);
    const filePath = entry.slice(separator + 1);
    if (isForbiddenPath(filePath)) {
      console.error(`Private path in history: ${filePath}`);
      problems += 1;
    }
    if (scannedBlobs.has(blob)) {
      continue;
    }
    scannedBlobs.add(blob);
    const size = Number(execFileSync('git', ['cat-file', '-s', blob], { encoding: 'utf8' }));
    if (size > MAX_SCAN_BYTES) {
      skippedLargeBlobs += 1;
      continue;
    }
    const content = execFileSync('git', ['show', blob], {
      encoding: 'utf8',
      maxBuffer: 5_000_000,
    });
    if (containsSecret(content, knownSecrets)) {
      console.error(`Possible secret in history:${filePath}`);
      problems += 1;
    }
  }
  return { problems, skippedLargeBlobs };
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
  const scannedBlobs = new Set<string>();
  let problems = 0;
  let skippedLargeBlobs = 0;
  for (const commit of commits) {
    const result = scanCommitEntries(commit, scannedBlobs, knownSecrets);
    problems += result.problems;
    skippedLargeBlobs += result.skippedLargeBlobs;
  }
  return { commits: commits.length, problems, skippedLargeBlobs };
}

const knownSecrets = collectKnownSecrets();
const paths = listPublishablePaths();
// Generated browser files are excluded from Git, but they are public on deployment.
const browserAssets = listBuiltBrowserAssets();
// Check published Git objects too; never print matching contents or secrets.
const history = scanGitHistory(knownSecrets);
const totalProblems =
  scanWorkingTree(paths, knownSecrets) +
  scanBuiltAssets(browserAssets, knownSecrets) +
  history.problems;

if (totalProblems > 0) {
  process.exitCode = 1;
} else {
  console.log(
    `Publication scan passed for ${paths.length} paths, ${browserAssets.length} browser assets and ${history.commits} commits (${history.skippedLargeBlobs} history blobs over 2 MB excluded). Pattern scanning does not replace manual review.`,
  );
}
