import assert from 'node:assert/strict';
import { fixture } from './support.js';
const { env, fetch, sqlite } = fixture();
const token = env.APP_TOKEN;

const base = 'http://127.0.0.1:8766';
async function request(path: string, method = 'GET', data?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  return { status: response.status, data: await response.json() };
}

const input = {
  id: 'api-check-' + crypto.randomUUID(),
  date: '2024-02-29',
  time: '09:30',
  title: '<script>Text</script>',
  points: -4,
  context: 'Context\n\n' + 'Long context. '.repeat(400),
  description: 'Description\n\n' + 'Long description. '.repeat(400),
};
let version = 1;
try {
  assert.equal(
    (await request('/api/events', 'POST', { ...input, date: '2025-02-29' })).status,
    400,
  );
  const created = await request('/api/events', 'POST', input);
  assert.equal(created.status, 201);
  assert.equal(created.data.event.description, input.description);
  assert.equal((await request('/api/events', 'POST', input)).status, 201);
  assert.equal((await request('/api/events', 'POST', { ...input, points: 2 })).status, 409);
  const listed = await request('/api/events');
  assert.equal(listed.data.events.filter(({ id }) => id === input.id).length, 1);
  const patch = await request('/api/events/' + input.id, 'PATCH', { version, points: 12 });
  assert.equal(patch.status, 200);
  version = patch.data.event.version;
  assert.equal(version, 2);
  assert.equal(
    (await request('/api/events/' + input.id, 'PATCH', { version: 1, title: 'stale' })).status,
    409,
  );
  assert.equal((await request('/api/events/' + input.id + '?version=1', 'DELETE')).status, 409);
} finally {
  await request('/api/events/' + input.id + '?version=' + version, 'DELETE');
}
assert.equal((await request('/api/events/' + input.id)).status, 404);

console.log('Event API checks passed.');

sqlite.close();
