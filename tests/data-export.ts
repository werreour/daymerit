import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { markdownExport } from '../src/client/settings/data-export.js';
import { ensureUser } from '../src/server/auth/users.js';
import { fixture } from './support.js';

const { env, fetch, sqlite } = fixture();
await ensureUser(env, '123');
await ensureUser(env, 'other');
const guide = {
  notes: '## General instruction\n\n**Keep it meaningful.**',
  rules: [
    {
      id: 'focus',
      title: 'Focus',
      unit: 'session',
      points: { min: 1, max: 10 },
      criteria: '- Choose by effort.',
    },
  ],
};
sqlite
  .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
  .run(JSON.stringify(guide), '123');
for (let index = 0; index < 64; index++)
  sqlite
    .prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(
      'export-' + index,
      '2026-12-05',
      '09:30',
      'Focused work ' + index,
      index === 0 ? -3 : 2,
      'Context 🌿\n\n' + 'Long context. '.repeat(400),
      '## Notes\n\n- A useful result.',
      '123',
    );
sqlite
  .prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  )
  .run('private-other', '2026-12-06', '12:00', 'OTHER USER PRIVATE', 3, '', '', 'other');
const paths: string[] = [];
async function read(path: string) {
  paths.push(path);
  const response = await fetch('https://daymerit.test' + path, {
    headers: { Authorization: 'Bearer ' + env.APP_TOKEN },
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
const archive = unzipSync(await markdownExport(read));
const files = Object.fromEntries(
  Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]),
);
assert.deepEqual(Object.keys(files).sort(), [
  'README.md',
  'account.md',
  'days/2026-12-05.md',
  'scoring-guide.md',
]);
assert.equal((files['days/2026-12-05.md']?.match(/^## 09:30/gm) || []).length, 64);
assert.ok(files['days/2026-12-05.md']?.includes('Context 🌿'));
assert.ok(files['days/2026-12-05.md']?.includes('**Points:** -3'));
assert.ok(files['scoring-guide.md']?.includes('Points per session: 1 to 10'));
assert.ok(files['scoring-guide.md']?.includes('**Keep it meaningful.**'));
assert.ok(
  paths.some((path) => path.includes('cursor=50&snapshot=')),
  'All pages are exported',
);
assert.ok(!Object.values(files).join('').includes('OTHER USER PRIVATE'));
assert.ok(!Object.values(files).join('').includes(env.APP_TOKEN));
await assert.rejects(
  markdownExport(async (path) => {
    if (path.includes('cursor=50'))
      sqlite.prepare('UPDATE events SET points=3 WHERE id=?').run('export-0');
    return read(path);
  }),
  /Calendar changed/,
);
let guides = 0;
await assert.rejects(
  markdownExport(async (path) => {
    if (path === '/api/rubric' && ++guides === 2)
      sqlite.prepare('UPDATE user_rubrics SET version=version+1 WHERE user_id=?').run('123');
    return read(path);
  }),
  /Calendar changed/,
);
await assert.rejects(
  markdownExport(async (path) => {
    const response = await fetch('https://daymerit.test' + path);
    if (!response.ok) throw Error('Unauthenticated');
    return response.json();
  }),
  /Unauthenticated/,
);
sqlite.prepare('DELETE FROM events WHERE user_id=?').run('123');
assert.deepEqual(Object.keys(unzipSync(await markdownExport(read))).sort(), [
  'README.md',
  'account.md',
  'scoring-guide.md',
]);
sqlite.close();
console.log(
  'Markdown ZIP export: all pages, long text, ranges, user isolation, no credentials, concurrent changes and empty accounts passed.',
);
