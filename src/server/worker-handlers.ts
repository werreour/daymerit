import { sweepExpired } from './models/expiry.js';
import { pruneUsage } from './models/usage.js';
import { isCurrentGeneration } from './models/preview.js';
import type { MessageBatch } from '@cloudflare/workers-types';
import { app } from './routes.js';
import type { Env } from './core/types.js';
import { queueGeneration } from './core/preview.js';
import { consumeScoring } from './http/scoring-queue.js';
import { consumeMail, recoverMail } from './use-cases/auth/mail-queue.js';
import { recoverScoring } from './models/scoring-work.js';
import { pruneBotHistory } from './models/retention.js';

export default {
  fetch: (request: Request, env: Env, ctx?: Parameters<typeof app.fetch>[2]) =>
    app.fetch(request, env, ctx),
  async queue(batch: MessageBatch<unknown>, env: Env) {
    const mail = batch.queue.endsWith('-mail');
    if (!mail && !batch.queue.endsWith('-scoring')) {
      throw Error('Unexpected queue binding');
    }
    for (const message of batch.messages) {
      try {
        if (mail) {
          await consumeMail(env, message.body);
          message.ack();
          continue;
        }
        const settled = await consumeScoring(env, message.body);
        if (settled) {
          message.ack();
        } else {
          message.retry({ delaySeconds: Math.min(60, 5 * message.attempts) });
        }
      } catch {
        console.error('Background delivery failed', {
          queue: batch.queue,
          attempt: message.attempts,
        });
        message.retry({ delaySeconds: 30 });
      }
    }
  },
  async scheduled(event: { cron: string }, env: Env) {
    const current = await isCurrentGeneration(env, queueGeneration(env));
    if (!current) {
      return;
    }
    if (event.cron === '0 3 * * *') {
      await pruneBotHistory(env);
      return;
    }
    await Promise.all([
      recoverScoring(env),
      recoverMail(env),
      pruneUsage(env),
      sweepExpired(env),
      pruneBotHistory(env),
    ]);
  },
};
