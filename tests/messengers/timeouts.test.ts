import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { botText } from '../../src/server/use-cases/bot/language.js';
import { channels, isReply, modelReply, queued } from './queued-fixture.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function simulateDeadline() {
  const controller = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
    ms === 120_000 ? controller.signal : timeout(ms),
  );
  return () => controller.abort(new DOMException('Deadline reached', 'TimeoutError'));
}

const answer = () =>
  modelReply(JSON.stringify({ inScope: false, language: 'Spanish', threadId: null }));
const accepted = () => Response.json({ ok: true, result: { message_id: 1 } });

for (const channel of channels) {
  test(`${channel} warns about completed changes when the next model step times out`, async ({
    onTestFinished,
  }) => {
    const q = await queued(channel);
    onTestFinished(() => q.sqlite.close());
    const expire = simulateDeadline();
    const sent: string[] = [];
    let requested = false;
    const provider: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const body = typeof init?.body === 'string' ? init.body : '';
      if (!url.startsWith('https://api.x.ai/')) {
        if (isReply(url, init)) {
          sent.push(body);
        }
        return accepted();
      }
      if (body.includes('scope and conversation router')) {
        return modelReply(JSON.stringify({ inScope: true, language: 'English', threadId: null }));
      }
      if (!requested) {
        requested = true;
        return Response.json({
          output: [
            {
              type: 'function_call',
              name: 'set_point_target',
              call_id: 'saved',
              arguments: JSON.stringify({ period: 'day', points: 25 }),
            },
          ],
        });
      }
      expire();
      return new Promise<Response>(() => {});
    };
    assert.ok(await q.run(provider));
    assert.ok(await q.run(provider));
    assert.equal(
      q.sqlite.prepare('SELECT target_hundredths FROM users').get()?.target_hundredths,
      2500,
    );
    assert.equal(q.sqlite.prepare('SELECT count(*) n FROM bot_operations').get()?.n, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /120 seconds.*changes were saved.*before trying again/);
  });
  for (const scenario of ['accepted', 'rejected', 'unlinked']) {
    test(`${channel} settles one timeout even with late model completion and notice ${scenario}`, async ({
      onTestFinished,
    }) => {
      const q = await queued(channel, 'es');
      onTestFinished(() => q.sqlite.close());
      const expire = simulateDeadline();
      let models = 0;
      const replies: string[] = [];
      let finish = () => {};
      const provider: typeof fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.startsWith('https://api.x.ai/')) {
          models++;
          if (scenario === 'unlinked') {
            q.sqlite.prepare('DELETE FROM linked_accounts WHERE provider_id=?').run(q.senderId);
          }
          expire();
          return new Promise<Response>((resolve) => {
            finish = () => resolve(answer());
          });
        }
        if (isReply(url, init)) {
          replies.push(
            init?.signal?.aborted ? 'aborted' : typeof init?.body === 'string' ? init.body : '',
          );
          if (scenario === 'rejected') {
            throw Error('Notice delivery failed');
          }
        }
        return accepted();
      };
      assert.equal(await q.run(provider), true);
      assert.equal(await q.run(provider), true);
      finish();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(models, 1);
      assert.equal(replies.length, scenario === 'unlinked' ? 0 : 1);
      if (scenario !== 'unlinked') {
        assert.ok(replies[0]?.includes(botText('es', 'requestTimedOut')), replies[0]);
      }
      assert.equal(
        q.sqlite.prepare('SELECT status FROM messenger_deliveries').get()?.status,
        'failed',
      );
    });
  }

  test(`${channel} sends no failure for a reply just before the deadline`, async ({
    onTestFinished,
  }) => {
    const q = await queued(channel, 'es');
    onTestFinished(() => q.sqlite.close());
    vi.useFakeTimers({ toFake: ['Date'] });
    const expire = simulateDeadline();
    const replies: string[] = [];
    const provider: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith('https://api.x.ai/')) {
        return answer();
      }
      if (isReply(url, init)) {
        vi.setSystemTime(Date.now() + 119_999);
        replies.push(typeof init?.body === 'string' ? init.body : '');
      }
      return accepted();
    };
    assert.equal(await q.run(provider), true);
    expire();
    assert.equal(await q.run(provider), true);
    assert.equal(replies.length, 1);
    assert.ok(!replies[0]?.includes('120 seconds'));
    assert.equal(q.sqlite.prepare('SELECT status FROM messenger_deliveries').get()?.status, 'done');
  });
}
