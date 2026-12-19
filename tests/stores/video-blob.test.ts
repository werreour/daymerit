import assert from 'node:assert/strict';
import { afterEach, describe, test, vi } from 'vitest';
import {
  evictVideoBlob,
  getCachedVideoBlob,
  loadVideoBlob,
  releaseVideoBlob,
  retainVideoBlob,
} from '../../src/client/assistant/video-blob.js';

function stubObjectUrls() {
  let nextId = 0;
  const created: string[] = [];
  const revoked: string[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:mock-video-${++nextId}`;
    created.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    revoked.push(url);
  });
  return { created, revoked };
}

function mp4Response(): Response {
  return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
    status: 200,
    headers: { 'Content-Type': 'video/mp4' },
  });
}

describe('video-blob loader', () => {
  afterEach(() => {
    releaseVideoBlob();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test('deduplicates in-flight downloads and reuses the cached blob URL while retained', async () => {
    const { created } = stubObjectUrls();
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/chatgpt.mp4');
    const first = loadVideoBlob('/connect-media/chatgpt.mp4');
    const second = loadVideoBlob('/connect-media/chatgpt.mp4');
    assert.equal(fetchMock.mock.calls.length, 1);

    resolveFetch(mp4Response());
    const [urlA, urlB] = await Promise.all([first, second]);
    assert.equal(urlA, 'blob:mock-video-1');
    assert.equal(urlB, urlA);
    assert.equal(created.length, 1);
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), urlA);

    const cached = await loadVideoBlob('/connect-media/chatgpt.mp4');
    assert.equal(cached, urlA);
    assert.equal(fetchMock.mock.calls.length, 1);
  });

  test('evicts failed in-flight loads so retries succeed and revokes evicted cached blobs', async () => {
    const { created, revoked } = stubObjectUrls();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('server error', { status: 500 }))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(mp4Response());
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/grok.mp4');
    await assert.rejects(loadVideoBlob('/connect-media/grok.mp4'), /Video fetch failed \(500\)/);
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), undefined);
    assert.equal(created.length, 0);

    await assert.rejects(loadVideoBlob('/connect-media/grok.mp4'), /network down/);
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), undefined);

    const url = await loadVideoBlob('/connect-media/grok.mp4');
    assert.equal(url, 'blob:mock-video-1');
    assert.equal(fetchMock.mock.calls.length, 3);

    evictVideoBlob('/connect-media/grok.mp4');
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), undefined);
    assert.deepEqual(revoked, ['blob:mock-video-1']);
  });

  test('rejects non-video content types without caching a blob URL', async () => {
    const { created } = stubObjectUrls();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('<html>not a video</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      )
      .mockResolvedValueOnce(mp4Response());
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/claude.mp4');
    await assert.rejects(
      loadVideoBlob('/connect-media/claude.mp4'),
      /Unexpected video content type: text\/html/,
    );
    assert.equal(created.length, 0);
    assert.equal(getCachedVideoBlob('/connect-media/claude.mp4'), undefined);

    const url = await loadVideoBlob('/connect-media/claude.mp4');
    assert.equal(url, 'blob:mock-video-1');
  });

  test('revokes immediately without caching when a download resolves with zero retainers', async () => {
    const { revoked } = stubObjectUrls();
    let resolveFetch!: (response: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/chatgpt.mp4');
    const pending = loadVideoBlob('/connect-media/chatgpt.mp4');
    releaseVideoBlob('/connect-media/chatgpt.mp4');

    resolveFetch(mp4Response());
    const unretainedUrl = await pending;
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), undefined);
    assert.deepEqual(revoked, [unretainedUrl]);
  });

  test('keeps a cached blob alive across multiple retainers until the final release', async () => {
    const { revoked } = stubObjectUrls();
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => mp4Response());
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/chatgpt.mp4');
    retainVideoBlob('/connect-media/chatgpt.mp4');
    const url = await loadVideoBlob('/connect-media/chatgpt.mp4');
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), url);

    releaseVideoBlob('/connect-media/chatgpt.mp4');
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), url);
    assert.deepEqual(revoked, []);

    releaseVideoBlob('/connect-media/chatgpt.mp4');
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), undefined);
    assert.deepEqual(revoked, [url]);
  });

  test('stale download finishing last does not revoke another retained source', async () => {
    const { revoked } = stubObjectUrls();
    let resolveChatgpt!: (response: Response) => void;
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('chatgpt')) {
        return new Promise<Response>((resolve) => {
          resolveChatgpt = resolve;
        });
      }
      return Promise.resolve(mp4Response());
    });
    vi.stubGlobal('fetch', fetchMock);

    retainVideoBlob('/connect-media/chatgpt.mp4');
    const staleChatgpt = loadVideoBlob('/connect-media/chatgpt.mp4');

    // Switch to Grok while ChatGPT is still in flight.
    releaseVideoBlob('/connect-media/chatgpt.mp4');
    retainVideoBlob('/connect-media/grok.mp4');
    const grokUrl = await loadVideoBlob('/connect-media/grok.mp4');
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), grokUrl);

    // ChatGPT resolves later with 0 retainers: it revokes only itself and leaves Grok untouched.
    resolveChatgpt(mp4Response());
    const chatgptUrl = await staleChatgpt;
    assert.equal(getCachedVideoBlob('/connect-media/chatgpt.mp4'), undefined);
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), grokUrl);
    assert.deepEqual(revoked, [chatgptUrl]);

    releaseVideoBlob();
    assert.equal(getCachedVideoBlob('/connect-media/grok.mp4'), undefined);
    assert.deepEqual(revoked, [chatgptUrl, grokUrl]);
  });
});
