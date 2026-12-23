import { setTimeout as sleep } from 'node:timers/promises';
import { GrammyError, HttpError } from 'grammy/web';
import { z } from 'zod';
import type { Target } from './worker-config.js';
import { ReleaseError } from './installation.js';

type Step =
  | 'version'
  | 'webhook without secret'
  | 'webhook with wrong secret'
  | 'webhook with valid secret'
  | 'setWebhook'
  | 'getWebhookInfo before retry'
  | 'getWebhookInfo';
type Failure = { reason: string; retry: boolean; seconds?: number };

export class UnexpectedStatus extends ReleaseError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function temporary(code: number) {
  return code === 408 || code === 429 || (code >= 500 && code <= 599);
}

// Provider errors can contain the token, webhook URL and request payload.
function telegramFailure(step: Step, error: GrammyError): Failure {
  const code = z.int().min(100).max(599).safeParse(error.error_code);
  if (!code.success) {
    return { reason: 'invalid Telegram response', retry: false };
  }
  const reason = `Telegram ${code.data}`;
  if (code.data === 400 && /failed to resolve host/i.test(error.description)) {
    return { reason: 'Telegram 400 DNS failure', retry: true };
  }
  if (code.data === 429) {
    const delay = z.int().min(0).max(30).safeParse(error.parameters?.retry_after);
    return delay.success ? { reason, retry: true, seconds: delay.data } : { reason, retry: false };
  }
  return { reason, retry: step === 'getWebhookInfo' && temporary(code.data) };
}

function classify(step: Step, error: unknown): Failure {
  if (error instanceof UnexpectedStatus) {
    return { reason: `HTTP ${error.status}`, retry: temporary(error.status) };
  }
  if (error instanceof GrammyError) {
    return telegramFailure(step, error);
  }
  if (step === 'version' && error instanceof z.ZodError) {
    return { reason: 'build ID mismatch', retry: true };
  }
  const cause = error instanceof HttpError ? error.error : error;
  const timeout =
    cause instanceof Error &&
    (cause.name === 'TimeoutError' || cause.message.includes('timed out after'));
  const network =
    error instanceof HttpError || (error instanceof TypeError && error.message === 'fetch failed');
  if (timeout || network) {
    // Registration drops pending updates. Never replay a write with an unknown outcome.
    return { reason: timeout ? 'timeout' : 'transport error', retry: step !== 'setWebhook' };
  }
  return {
    reason: error instanceof SyntaxError ? 'invalid JSON' : 'unexpected failure',
    retry: false,
  };
}

export async function checkPreview<T>(
  target: Target,
  step: Step,
  adapter: { progress: (message: string) => void; pause?: (ms: number) => Promise<void> },
  run: (attempt: number) => Promise<T>,
): Promise<T> {
  if (target !== 'preview') {
    return run(1);
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(attempt);
    } catch (error) {
      if (error instanceof ReleaseError && !(error instanceof UnexpectedStatus)) {
        throw error;
      }
      const failure = classify(step, error);
      const message = `Preview ${step} attempt ${attempt} failed (${failure.reason}).`;
      if (!failure.retry || attempt === 3 || step === 'getWebhookInfo before retry') {
        throw new ReleaseError(message);
      }
      const delay = Math.max(attempt === 1 ? 2 : 6, failure.seconds ?? 0);
      adapter.progress(`${message} Retrying in ${delay}s.`);
      await (adapter.pause ?? sleep)(delay * 1000);
    }
  }
}
