// Explicit in-memory Cloudflare RateLimit binding doubles for Node preview and tests.
// Never imported by production Worker code.

export interface MemoryRateLimit extends RateLimit {
  reset(): void;
}

export interface MemoryRateLimitBindings {
  RL_BURST_20M: MemoryRateLimit;
  RL_BURST_60M: MemoryRateLimit;
  RL_BURST_120M: MemoryRateLimit;
}

export interface MemoryRateLimitBundle {
  bindings: MemoryRateLimitBindings;
  reset(): void;
}

interface CounterEntry {
  count: number;
  resetAt: number;
}

const defaultNowSeconds = (): number => Math.floor(Date.now() / 1000);

export function createMemoryRateLimit(
  limit: number,
  periodSeconds: number,
  now: () => number = defaultNowSeconds,
): MemoryRateLimit {
  const counters = new Map<string, CounterEntry>();
  return {
    async limit(options) {
      const current = now();
      const delta = options.delta ?? 1;
      if (!Number.isInteger(delta) || delta < 1) {
        throw new RangeError('Rate limit delta must be a positive integer.');
      }
      const existing = counters.get(options.key);
      if (!existing || existing.resetAt <= current) {
        if (delta > limit) {
          return { success: false };
        }
        counters.set(options.key, { count: delta, resetAt: current + periodSeconds });
        return { success: true };
      }
      if (existing.count + delta > limit) {
        return { success: false };
      }
      existing.count += delta;
      return { success: true };
    },
    reset() {
      counters.clear();
    },
  };
}

export function createMemoryRateLimits(
  now: () => number = defaultNowSeconds,
): MemoryRateLimitBundle {
  const bindings: MemoryRateLimitBindings = {
    RL_BURST_20M: createMemoryRateLimit(20, 60, now),
    RL_BURST_60M: createMemoryRateLimit(60, 60, now),
    RL_BURST_120M: createMemoryRateLimit(120, 60, now),
  };
  return {
    bindings,
    reset() {
      bindings.RL_BURST_20M.reset();
      bindings.RL_BURST_60M.reset();
      bindings.RL_BURST_120M.reset();
    },
  };
}
