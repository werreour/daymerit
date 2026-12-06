import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
const paths = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean);
const forbidden =
  /(^|\/)(?:\.env(?:\..*)?|\.dev\.vars.*|\.production-token|\.local-api-token|\.local-password-pepper|\.telegram-auth-.*|node_modules|dist|\.wrangler|\.playwright|output|tutorial-videos|\.private-backups)(?:\/|$)/;
const examples = new Set(['.env.example', '.env.production.example']);
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/,
  /\bxai-[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{32,}\b/,
];
// Compare known private values without printing them or loading them into the process environment.
const knownSecrets: string[] = [];
for (const path of ['.env', '.env.production', '.dev.vars']) {
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z_]*(?:TOKEN|SECRET|API_KEY|PEPPER))\s*=\s*(.*)$/);
    if (!match) continue;
    const value = match[2]!.trim().replace(/^['"]|['"]$/g, '');
    if (value.length >= 16) knownSecrets.push(value);
  }
}
for (const path of ['.production-token', '.local-api-token', '.local-password-pepper']) {
  if (existsSync(path)) knownSecrets.push(readFileSync(path, 'utf8').trim());
}
let problems = 0;
function scan(path: string, contents: string) {
  if (
    patterns.some((pattern) => pattern.test(contents)) ||
    knownSecrets.some((secret) => secret.length >= 16 && contents.includes(secret))
  ) {
    console.error('Possible secret in ' + path);
    problems++;
  }
}
for (const path of paths) {
  if (forbidden.test(path) && !examples.has(path)) {
    console.error('Private/generated path would be published: ' + path);
    problems++;
    continue;
  }
  if (statSync(path).isFile() && statSync(path).size < 2_000_000)
    scan(path, readFileSync(path, 'utf8'));
}
// Check published Git objects too; never print matching contents or secrets.
const commits = execFileSync('git', ['rev-list', '--all'], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter(Boolean);
for (const commit of commits) {
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', commit], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter(Boolean);
  for (const path of files) {
    if (forbidden.test(path) && !examples.has(path)) {
      console.error('Private path in history: ' + path);
      problems++;
    }
    scan(
      'history:' + path,
      execFileSync('git', ['show', commit + ':' + path], {
        encoding: 'utf8',
        maxBuffer: 5_000_000,
      }),
    );
  }
}
if (problems) process.exitCode = 1;
else
  console.log(
    'Publication scan passed for ' +
      paths.length +
      ' paths and ' +
      commits.length +
      ' commits. Pattern scanning does not replace manual review.',
  );
