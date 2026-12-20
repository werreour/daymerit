import { z } from 'zod';
import { discardBody, providerRequest, readJson } from '../http.js';
import type { XaiClientOptions } from './client.js';

const XAI_RESPONSES_URL = 'https://api.x.ai/v1/responses';
export const MAX_AI_RESPONSE_BYTES = 256_000;

export const modelItem = z.looseObject({
  type: z.string().optional(),
  role: z.string().optional(),
  content: z
    .union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string().optional() }))])
    .optional(),
  call_id: z.string().optional(),
  name: z.string().optional(),
  arguments: z.string().optional(),
  output: z.string().optional(),
});
export type ModelItem = z.infer<typeof modelItem>;

const modelResponse = z.looseObject({
  output: z.array(modelItem).default([]),
  status: z.string().optional(),
  incomplete_details: z.object({ reason: z.string().optional() }).nullable().optional(),
});
export type ModelResponse = z.infer<typeof modelResponse>;

export async function requestResponse(
  { key, fetcher = fetch, onResponse }: XaiClientOptions,
  model: string,
  options: Record<string, unknown>,
) {
  const result = await providerRequest(fetcher, XAI_RESPONSES_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      store: false,
      ...options,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!result.ok) {
    await discardBody(result);
    throw Error(`AI request failed (${result.status}).`);
  }
  const payload = await readJson(result, MAX_AI_RESPONSE_BYTES, (reason) =>
    Error(reason === 'empty' ? 'AI response body is empty.' : 'AI response is too large.'),
  );
  await onResponse?.(payload);
  const data = modelResponse.parse(payload);
  if (data.status === 'incomplete') {
    throw Error('AI response was incomplete.');
  }
  return data;
}
