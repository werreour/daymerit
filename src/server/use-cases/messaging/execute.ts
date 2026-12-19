import type { Env } from '../../core/types.js';
import type { Messenger } from '../../core/messenger.js';
import { assertScoringOwner, type PendingScoring } from '../../models/scoring-work.js';
import { messengerRegistration } from '../../models/users.js';
import {
  claimDeliveryLease,
  MAX_DELIVERY_ATTEMPTS,
  type DeliveryLease,
} from '../../models/deliveries.js';
import { BotExecutionLimitError, PostDeliveryError } from '../bot/scoring-agent.js';
import { admitBotUpdateRateLimit, notifyLimit, type BotRateLimitKind } from './intake.js';

type Outcome = 'settled' | 'busy' | 'retry';
type Notice = 'requestTimedOut' | 'requestFailed' | 'rateLimited';

export interface Execution {
  renew: () => Promise<void>;
  fetcher: typeof fetch;
  delivered: () => void;
  bind: (userId: string) => void;
}

interface Delivery {
  env: Env;
  channel: Messenger;
  senderId: string;
  id: string;
  kind: BotRateLimitKind;
  work: PendingScoring | undefined;
  fetcher: typeof fetch;
  run: (execution: Execution) => Promise<void>;
  notify: (key: Notice, fetcher: typeof fetch) => Promise<void>;
  classify: (error: unknown) => { cause: unknown; terminal: boolean; silent: boolean };
}

function boundedFetch(send: typeof fetch, deadline: AbortSignal): typeof fetch {
  return async (url, init) => {
    deadline.throwIfAborted();
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    return send(url, { ...init, signal });
  };
}

// A provider may ignore cancellation. Stop waiting and fence all subsequent work.
async function until(deadline: AbortSignal, task: () => Promise<void>) {
  deadline.throwIfAborted();
  let cancel: () => void = () => {};
  const expired = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error('Delivery deadline exceeded.', { cause: deadline.reason }));
    deadline.addEventListener('abort', cancel, { once: true });
  });
  try {
    await Promise.race([task(), expired]);
  } finally {
    deadline.removeEventListener('abort', cancel);
  }
}

async function notify(delivery: Delivery, key: Notice, owner?: string) {
  const deadline = AbortSignal.timeout(5_000);
  try {
    await until(deadline, async () => {
      if (owner) {
        // A duplicate wake-up can already have discarded the settled queue payload.
        const current = await messengerRegistration(delivery.env, delivery.senderId);
        if (!current?.accepted || current.id !== owner) {
          return;
        }
      }
      await delivery.notify(key, boundedFetch(delivery.fetcher, deadline));
    });
  } catch {
    // A notice is best effort. Never replay a settled update.
  }
}

async function unowned(lease: DeliveryLease): Promise<Outcome> {
  const settled = await lease.isSettled();
  return settled ? 'settled' : 'retry';
}

async function admit(delivery: Delivery, lease: DeliveryLease): Promise<Outcome | null> {
  const { env, id, kind, senderId } = delivery;
  const admission = await admitBotUpdateRateLimit(env, id, lease.attempt, kind, senderId);
  if (admission.status === 'lease_lost') {
    return unowned(lease);
  }
  if (admission.status === 'rate_limited') {
    const released = await lease.release(true);
    if (!released) {
      return unowned(lease);
    }
    await notifyLimit(env, kind, senderId, admission.retryAfter, () =>
      notify(delivery, 'rateLimited', delivery.work?.user_id),
    );
    return 'settled';
  }
  return null;
}

interface Attempt {
  owner: string | undefined;
  delivered: boolean;
  deadline: AbortSignal;
}

async function failDelivery(
  delivery: Delivery,
  lease: DeliveryLease,
  attempt: Attempt,
  error: unknown,
): Promise<Outcome> {
  const { cause, terminal, silent } = delivery.classify(error);
  const timedOut = attempt.deadline.aborted;
  const stop =
    timedOut ||
    terminal ||
    cause instanceof BotExecutionLimitError ||
    lease.attempt >= MAX_DELIVERY_ATTEMPTS;
  const released = await lease.release(stop);
  console.error('Messenger delivery failed', {
    channel: delivery.channel,
    attempt: lease.attempt,
    kind: cause instanceof Error ? cause.name : 'unknown',
  });
  if (!released) {
    return unowned(lease);
  }
  if (!stop) {
    return 'retry';
  }
  if (!silent && !attempt.delivered && !(cause instanceof PostDeliveryError)) {
    await notify(delivery, timedOut ? 'requestTimedOut' : 'requestFailed', attempt.owner);
  }
  return 'settled';
}

export async function executeDelivery(delivery: Delivery): Promise<Outcome> {
  const { env, id, work } = delivery;
  const claim = await claimDeliveryLease(env.DB, id);
  if ('outcome' in claim) {
    return claim.outcome;
  }
  const { lease } = claim;
  const deadline = AbortSignal.timeout(120_000);
  const attempt: Attempt = { deadline, delivered: false, owner: work?.user_id };
  const renew = async () => {
    deadline.throwIfAborted();
    if (work) {
      await assertScoringOwner(env, work);
    }
    await lease.renew();
    deadline.throwIfAborted();
  };
  try {
    if (!claim.rateAdmitted) {
      const outcome = await admit(delivery, lease);
      if (outcome) {
        return outcome;
      }
    }
    await until(deadline, () =>
      delivery.run({
        renew,
        fetcher: boundedFetch(delivery.fetcher, deadline),
        delivered: () => {
          attempt.delivered = true;
        },
        bind: (owner) => {
          attempt.owner = owner;
        },
      }),
    );
    const completed = await lease.complete();
    return completed ? 'settled' : unowned(lease);
  } catch (error) {
    return failDelivery(delivery, lease, attempt, error);
  }
}
