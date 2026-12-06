import assert from 'node:assert/strict';
import { fixture } from './support.js';
const { env: config, fetch, sqlite } = fixture();
const userId = config.TELEGRAM_ALLOWED_USER_IDS.split(/[\s,]+/).find(Boolean) || '123';
async function api(path: string, data: Record<string, unknown>) {
  const response = await fetch('http://127.0.0.1:8766' + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}
const id = 'store-test-' + crypto.randomUUID();
const turn = await api('/api/bot/turn', {
  id,
  chatId: '-999987651',
  userId,
  text: 'Store regression test',
});
const original = turn.rubric;
const call = (callId: string, name: string, args: unknown) =>
  api('/api/bot/tool', { turnId: id, userId, callId, name, args });
const guide = await call('rule', 'update_rubric', {
  version: original.version,
  document: {
    notes: original.notes,
    rules: [
      ...original.rules,
      {
        id: 'test-penalty',
        title: 'Test distraction',
        unit: 'occurrence',
        criteria: 'A test distraction.',
        points: -3,
      },
    ],
  },
});
try {
  const args = {
    title: 'Test activity',
    date: '2026-12-05',
    time: '10:00',
    context: 'English context',
    description: 'English description',
    ruleId: 'test-penalty',
    rubricVersion: guide.version,
    quantity: 2,
  };
  const added = await call('create', 'add_event', args);
  assert.equal(added.event.points, -6);
  assert.deepEqual(await call('create', 'add_event', args), added);
  await assert.rejects(call('foreign', 'add_event', { ...args, title: 'Русский заголовок' }), {
    status: 400,
  });
  await assert.rejects(call('stale', 'add_event', { ...args, rubricVersion: original.version }), {
    status: 409,
  });
  const edited = await call('edit', 'edit_event', {
    id: added.event.id,
    version: 1,
    changes: { points: 4 },
  });
  assert.equal(edited.event.version, 2);
  assert.deepEqual(
    await call('edit', 'edit_event', { id: added.event.id, version: 1, changes: { points: 4 } }),
    edited,
  );
  const deleted = await call('delete', 'delete_event', { id: added.event.id, version: 2 });
  assert.equal(deleted.deleted.id, added.event.id);
  assert.deepEqual(
    await call('delete', 'delete_event', { id: added.event.id, version: 2 }),
    deleted,
  );
} finally {
  const current = await call('current', 'read_rubric', {});
  await call('restore', 'update_rubric', {
    version: current.version,
    document: { notes: original.notes, rules: original.rules },
  });
}
console.log(
  'Bot store checks passed: backend scoring, negative points, operation replay, stale rubric, English validation, edit/delete receipts.',
);

sqlite.close();
