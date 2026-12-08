import { spawnSync } from 'node:child_process';
const tests = [
  'api',
  'auth',
  'bot-store',
  'conversation',
  'multiuser',
  'email-oauth',
  'email-verification',
  'mail',
  'data-export',
  'webhook',
  'mcp-client',
  'scope',
  'security',
  'migrations',
  'database-schema',
  'review-regressions',
  'tenant-boundaries',
  'security-limits',
  'cache-policy',
  'passwords',
  'password-strength',
];
for (const test of tests) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'tests/' + test + '.ts'], {
    stdio: 'inherit',
    env: { ...process.env, DAYMERIT_TEST: 'true' },
  });
  if (result.status !== 0) process.exit(result.status || 1);
}
