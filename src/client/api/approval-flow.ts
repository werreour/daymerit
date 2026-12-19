import * as z from 'zod';
import { accountApprovals, type ApprovalCoordinator, promptSchema } from './approval.js';
import { ApiError, responseFailure, SAVE_ERROR, REQUEST_ERROR } from './errors.js';
import type { TransportOptions } from './transport.js';

const renewalSchema = z.object({
  code: z.literal('RECENT_AUTH_REQUIRED'),
});
const pendingSchema = z.object({ status: z.literal('approval_required') });

export async function withApprovals(
  sendJson: (
    path: string,
    options: TransportOptions,
  ) => Promise<{ response: Response; data: unknown }>,
  path: string,
  request: TransportOptions = {},
  approvals: ApprovalCoordinator = accountApprovals,
): Promise<{ response: Response; data: unknown }> {
  const options = { ...request, signal: approvals.scope(request.signal) };
  let result = await sendJson(path, options);
  if (path === '/api/account/reauth') {
    return result;
  }
  const headers = new Headers(options.headers);
  let expectedAccount = options.expectedAccount;
  // A stale session and a separate channel approval may both be required.
  // Never replay an operation unless the server explicitly deferred it.
  for (let step = 0; step < 3; step++) {
    const renewal = renewalSchema.safeParse(result.data);
    const reauth = result.response.status === 401 && renewal.success;
    if (
      !reauth &&
      !(result.response.status === 202 && pendingSchema.safeParse(result.data).success)
    ) {
      break;
    }
    if (reauth) {
      result = await sendJson('/api/account/reauth', {
        method: 'POST',
        data: {},
        expectedAccount,
        signal: options.signal,
      });
      if (!result.response.ok) {
        return result;
      }
    }
    const challenge = promptSchema.parse(result.data);
    if (expectedAccount && expectedAccount !== challenge.account) {
      throw new ApiError('The signed-in account changed. Refresh and try again.', 409);
    }
    expectedAccount = challenge.account;
    if (challenge.channel === 'email') {
      headers.set('Daymerit-Approval', challenge.challenge);
      await approvals.prompt(challenge, options.signal, async (code, signal) => {
        headers.set('Daymerit-Code', code);
        result = await sendJson(path, { ...options, headers, expectedAccount, signal });
        if (result.response.ok) {
          return true;
        }
        const failure = responseFailure(result.response, result.data, SAVE_ERROR);
        if (failure.status === 429 && failure.applicationCode === 'RATE_LIMITED') {
          // Only offer another attempt with this code while it will still be valid.
          const retryAt = Date.now() + (failure.retryAfterSeconds ?? 0) * 1000;
          if (!challenge.expiresAt || retryAt < challenge.expiresAt) {
            throw failure;
          }
        }
        return failure.applicationCode !== 'INVALID_APPROVAL_CODE';
      });
      continue;
    }
    await approvals.prompt(challenge, options.signal);
    options.signal.throwIfAborted();
    if (
      !reauth &&
      (challenge.channel === 'telegram' ||
        challenge.channel === 'whatsapp' ||
        challenge.channel === 'discord')
    ) {
      headers.set('Daymerit-Approval', challenge.challenge);
    }
    result = await sendJson(path, { ...options, headers, expectedAccount });
  }
  if (result.response.status === 202 && pendingSchema.safeParse(result.data).success) {
    throw new ApiError(REQUEST_ERROR, 409);
  }
  return result;
}
