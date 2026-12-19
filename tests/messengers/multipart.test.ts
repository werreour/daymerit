import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { typingIndicator } from '../../src/server/use-cases/messaging/typing.js';
import { splitText } from '../../src/server/use-cases/messaging/split-text.js';
import { z } from 'zod';
import { channels, isReply, modelReply, queued } from './queued-fixture.js';
import { replyProgress } from '../../src/server/use-cases/messaging/reply-progress.js';

const outgoing = z.union([
  z.object({ text: z.string() }).transform((m) => m.text),
  z.object({ text: z.object({ body: z.string() }) }).transform((m) => m.text.body),
  z.object({ content: z.string() }).transform((m) => m.content),
]);

for (const channel of channels) {
  for (const scenario of ['single', 'multipart', 'multipart with a saved change']) {
    test(`${channel} resumes ${scenario} at the first unsent part`, async ({ onTestFinished }) => {
      const q = await queued(channel);
      onTestFinished(() => q.sqlite.close());
      const multi = scenario !== 'single';
      const write = scenario.endsWith('change');
      const reply = multi ? 'a'.repeat(2000) + 'b'.repeat(1800) + 'c'.repeat(400) : 'Hello';
      q.sqlite.exec(`
        CREATE TEMP TABLE checkpoints (part INTEGER);
        CREATE TEMP TRIGGER record_checkpoint AFTER UPDATE OF state ON bot_turns
        WHEN json_extract(NEW.state, '$[0].replyParts') > coalesce(json_extract(OLD.state, '$[0].replyParts'),0)
        BEGIN INSERT INTO checkpoints VALUES(json_extract(NEW.state, '$[0].replyParts')); END;
      `);
      const accepted: string[] = [];
      let attempts = 0;
      let answers = 0;
      let routes = 0;
      let tools = 0;
      const provider: typeof fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const body = typeof init?.body === 'string' ? init.body : '';
        if (url.startsWith('https://api.x.ai/')) {
          if (body.includes('scope and conversation router')) {
            routes++;
            return modelReply(
              JSON.stringify({ inScope: true, language: 'English', threadId: null }),
            );
          }
          if (body.includes('factual English summary')) {
            return modelReply('Done');
          }
          if (write && !tools) {
            tools++;
            return Response.json({
              output: [
                {
                  type: 'function_call',
                  name: 'set_point_target',
                  call_id: 'target',
                  arguments: JSON.stringify({ period: 'day', points: 25 }),
                },
              ],
            });
          }
          answers++;
          return modelReply(
            JSON.stringify({
              reply,
              destinations: [],
              claimedChanges: write ? ['set_point_target'] : [],
            }),
          );
        }
        if (isReply(url, init)) {
          attempts++;
          if (attempts === 2) {
            throw Error('Temporary outage before provider acceptance');
          }
          accepted.push(outgoing.parse(JSON.parse(body)));
        }
        return Response.json({ ok: true, result: { message_id: attempts } });
      };
      assert.equal(await q.run(provider), !multi);
      assert.equal(await q.run(provider), true);
      assert.equal(await q.run(provider), true);
      assert.equal(routes, 1);
      assert.equal(answers, 1);
      assert.equal(
        q.sqlite.prepare('SELECT count(*) n FROM bot_operations').get()?.n,
        write ? 1 : 0,
      );
      assert.equal(accepted.length, multi ? (channel === 'discord' ? 3 : 2) : 1);
      assert.ok(accepted.join('').startsWith(reply));
      const saved = q.sqlite
        .prepare('SELECT part FROM checkpoints')
        .all()
        .map((row) => row.part);
      assert.deepEqual(
        saved,
        Array.from({ length: accepted.length - 1 }, (_, i) => i + 1),
      );
    });
  }
}

test('existing chart turns still resume from their tool receipt', () => {
  const progress = replyProgress(
    [{ type: 'function_call_output', telegramSentParts: 2 }],
    async () => {},
  );
  assert.equal(progress.sentParts, 2);
});

test('messenger parts preserve whole characters and prefer nearby whitespace', () => {
  for (const size of [2000, 4096] as const) {
    const head = 'a'.repeat(size - 1);
    assert.deepEqual(splitText(`${head}b`, size), [`${head}b`]);
    assert.deepEqual(splitText(`${head}🚀`, size), [head, '🚀']);
    assert.deepEqual(splitText(`${head}\ntext`, size), [head, 'text']);
  }
});

test('typing keeps one refresh timer and cancels outstanding sends on stop', async () => {
  vi.useFakeTimers();
  try {
    const send = vi.fn(async (_signal: AbortSignal) => {
      throw Error('offline');
    });
    const indicator = typingIndicator(1000, send);
    indicator.start();
    indicator.start();
    await vi.advanceTimersByTimeAsync(1000);
    assert.equal(send.mock.calls.length, 2);
    indicator.stop();
    indicator.refresh();
    await vi.advanceTimersByTimeAsync(2000);
    assert.equal(send.mock.calls.length, 2);
    assert.equal(send.mock.calls[0]?.[0].aborted, true);
  } finally {
    vi.useRealTimers();
  }
});
