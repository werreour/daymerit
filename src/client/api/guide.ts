import * as z from 'zod';
import { guide, type Guide } from '../../shared/schemas.js';
import { requestConditionalJson, type ConditionalResult } from './transport.js';

export const guideSchema = z.object({
  notes: guide.shape.notes,
  rules: guide.shape.rules,
  version: z.number(),
  updatedAt: z.string(),
});

export function getScoringGuide(params: {
  expectedAccount: string;
  etag?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<ConditionalResult<Guide>> {
  return requestConditionalJson('/api/rubric', {
    schema: guideSchema,
    expectedAccount: params.expectedAccount,
    etag: params.etag,
    fallbackError: 'Could not load activities.',
    signal: params.signal,
  });
}
