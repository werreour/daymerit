import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateDocument } from '../src/shared/rubric.js';
const document: unknown = JSON.parse(
  await readFile(new URL('./demo-guide.json', import.meta.url), 'utf8'),
);
validateDocument(document, (message) => {
  throw Error(message);
});
const quoted = JSON.stringify(document).replaceAll("'", "''");
const directory = await mkdtemp(join(tmpdir(), 'ritm-demo-guide-'));
try {
  const file = join(directory, 'seed.sql');
  await writeFile(
    file,
    `UPDATE user_rubrics SET document='${quoted}',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE user_id=(SELECT user_id FROM account_emails WHERE email='demo@ritm.local');\nUPDATE user_revisions SET version=version+1 WHERE user_id=(SELECT user_id FROM account_emails WHERE email='demo@ritm.local');`,
  );
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--file=' + file], {
    stdio: 'inherit',
  });
} finally {
  await rm(directory, { recursive: true, force: true });
}
