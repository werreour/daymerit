import { z } from 'zod';
import { messengerFor, type Messenger } from '../../core/messenger.js';
import type { Env } from '../../core/types.js';
import { isCurrentGeneration } from '../../models/preview.js';
import {
  oldestScoring,
  settleScoring,
  SCORING_LIFETIME,
  type PendingScoring,
} from '../../models/scoring-work.js';

const envelope = z.object({
  id: z.union([
    z
      .string()
      .regex(/^-?\d+$/)
      .refine((id) => Number.isSafeInteger(Number(id))),
    z.templateLiteral(['dm_', z.uuid()]),
  ]),
  generation: z.string(),
});
type Consumer = (env: Env, job: PendingScoring, fetcher: typeof fetch) => Promise<boolean>;

export function scoringConsumer(channels: Record<Messenger, Consumer>) {
  return async (env: Env, body: unknown, fetcher: typeof fetch = fetch): Promise<boolean> => {
    const parsed = envelope.safeParse(body);
    if (!parsed.success) {
      console.error('Invalid scoring envelope');
      return true;
    }
    const { id, generation } = parsed.data;
    const current = await isCurrentGeneration(env, generation);
    if (!current) {
      return true;
    }
    const job = await oldestScoring(env, id);
    if (!job) {
      return true;
    }
    const channel = messengerFor(job.sender_id);
    const validId = channel === job.provider;
    if (validId && job.created_at > Date.now() - SCORING_LIFETIME * 1000) {
      const completed = await channels[channel](env, job, fetcher);
      if (!completed) {
        return false;
      }
    }
    const settled = await settleScoring(env, job);
    // An out-of-order delivery consumed a predecessor. Retain the requested wake-up.
    return settled && job.delivery_id === id;
  };
}
