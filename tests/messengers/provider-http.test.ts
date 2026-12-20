import {
  discordIdentity,
  DiscordAuthorizationError,
} from '../../src/server/integrations/discord/oauth.js';
import { z } from 'zod';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  discardBody,
  providerRequest,
  readJson,
  withDeadline,
} from '../../src/server/integrations/http.js';

test('a provider request observes both deadlines and refuses to start after expiry', async () => {
  for (const cancelDelivery of [true, false]) {
    const delivery = new AbortController();
    const provider = new AbortController();
    let calls = 0;
    const fetcher = withDeadline(async (_, init) => {
      calls++;
      assert.equal(init?.redirect, 'manual');
      const signal = init.signal;
      assert.ok(signal);
      assert.equal(signal.aborted, false);
      (cancelDelivery ? delivery : provider).abort();
      signal.throwIfAborted();
      return new Response();
    }, delivery.signal);
    await assert.rejects(
      providerRequest(fetcher, 'https://provider.test', { signal: provider.signal }),
      { name: 'AbortError' },
    );
    delivery.abort();
    await assert.rejects(
      providerRequest(fetcher, 'https://provider.test', { signal: AbortSignal.timeout(1000) }),
      { name: 'AbortError' },
    );
    assert.equal(calls, 1);
  }
});

test('declared and streamed byte limits cancel oversized provider responses', async () => {
  for (const length of ['9', '1', null]) {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(3));
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(stream, { headers: length ? { 'content-length': length } : {} });
    await assert.rejects(
      readJson(response, 4, (reason) => Error(reason)),
      /too large/,
    );
    assert.ok(cancelled);
  }
  assert.deepEqual(await readJson(new Response('"日"'), 5, (reason) => Error(reason)), '日');
  await assert.rejects(
    readJson(new Response(null), 5, (reason) => Error(reason)),
    /empty/,
  );
});

test('a provider cleanup failure cannot retry an accepted delivery', async () => {
  let cancelled = false;
  await discardBody(
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
          throw Error('Already closed');
        },
      }),
    ),
  );
  assert.equal(cancelled, true);
});

for (const stage of ['grant', 'profile']) {
  test(`Discord rejects refused, malformed and oversized ${stage} responses`, async () => {
    async function read(response: Response) {
      let calls = 0;
      const fetcher: typeof fetch = async () => {
        calls++;
        if (stage === 'profile' && calls === 1) {
          return Response.json({ access_token: 'synthetic', token_type: 'Bearer' });
        }
        return response;
      };
      try {
        return await discordIdentity('app', 'code', 'verifier', 'https://example.test', fetcher);
      } finally {
        assert.equal(calls, stage === 'profile' ? 2 : 1);
      }
    }
    await assert.rejects(read(new Response(null, { status: 403 })), DiscordAuthorizationError);
    await assert.rejects(read(Response.json({})), z.ZodError);
    await assert.rejects(read(new Response('x'.repeat(16385))), /Invalid provider response/);
  });
}
