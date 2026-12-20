import { readBoundedBytes } from '../../shared/bytes.js';

// Workers support manual redirects. Let the provider handle 3xx without following them.
export function providerRequest(
  fetcher: typeof fetch,
  url: string | URL,
  init: RequestInit & { signal: AbortSignal },
) {
  return fetcher(url, { ...init, redirect: 'manual' });
}

export function withDeadline(send: typeof fetch, deadline: AbortSignal): typeof fetch {
  return async (url, init) => {
    deadline.throwIfAborted();
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    return send(url, { ...init, signal });
  };
}

export async function discardBody(response: Response) {
  // A cleanup error must not turn a successful send into a duplicate delivery.
  await response.body?.cancel().catch(() => {});
}

export async function readBytes(
  response: Response,
  limit: number,
  invalid: (reason: 'empty' | 'too large') => Error,
) {
  if (Number(response.headers.get('Content-Length')) > limit) {
    await discardBody(response);
    throw invalid('too large');
  }
  if (!response.body) {
    throw invalid('empty');
  }
  return readBoundedBytes(response.body.getReader(), limit, () => invalid('too large'));
}

export async function readJson(
  response: Response,
  limit: number,
  invalid: (reason: 'empty' | 'too large') => Error,
): Promise<unknown> {
  const bytes = await readBytes(response, limit, invalid);
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}
