import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { ApprovalCoordinator } from '../../src/client/api/approval.js';
import { fetchRawJson } from '../../src/client/api/transport.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const prompt = { channel: 'password', account: 'a', salt: '0'.repeat(32) } as const;

test('a replaced approval cannot complete the new prompt', async () => {
  const approvals = new ApprovalCoordinator();
  const first = approvals.prompt(prompt);
  const stale = approvals.pending.peek();
  assert.ok(stale);
  const cancelled = assert.rejects(first, { name: 'AbortError' });
  const second = approvals.prompt(prompt);
  await cancelled;
  stale.complete();
  const active = approvals.pending.peek();
  assert.ok(active && !active.signal.aborted);
  active.complete();
  await second;
  assert.equal(approvals.pending.peek(), null);
});

test('a delayed response after an account switch cannot open an approval or replay a write', async () => {
  const approvals = new ApprovalCoordinator();
  const send = vi.fn(async () => {
    approvals.reset();
    return Response.json({ ...prompt, status: 'approval_required' }, { status: 202 });
  });
  vi.stubGlobal('fetch', send);
  await assert.rejects(
    fetchRawJson('/api/profile', { method: 'PATCH', expectedAccount: 'a' }, approvals),
    { name: 'AbortError' },
  );
  assert.equal(send.mock.calls.length, 1);
  assert.equal(approvals.pending.peek(), null);
});

test('an aborted approval cancels the caller without submitting the request again', async () => {
  const approvals = new ApprovalCoordinator();
  const send = vi.fn(async () =>
    Response.json({ ...prompt, status: 'approval_required' }, { status: 202 }),
  );
  vi.stubGlobal('fetch', send);
  const timer = new AbortController();
  const request = fetchRawJson(
    '/api/profile',
    { method: 'PATCH', expectedAccount: 'a', signal: timer.signal },
    approvals,
  );
  const cancelled = assert.rejects(request, { name: 'AbortError' });
  await vi.waitFor(() => assert.ok(approvals.pending.peek()));
  timer.abort(new DOMException('Timed out', 'TimeoutError'));
  await cancelled;
  assert.equal(approvals.pending.peek(), null);
  assert.equal(send.mock.calls.length, 1);
});
