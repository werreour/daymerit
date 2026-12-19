import { signal } from '@preact/signals';
import * as z from 'zod';
import { validDiscordUrl } from '../../shared/discord-auth.js';
import { validWhatsAppUrl } from '../../shared/whatsapp-auth.js';

export const promptSchema = z.discriminatedUnion('channel', [
  z.object({
    channel: z.literal('password'),
    account: z.string(),
    salt: z.string().regex(/^[a-f0-9]{32}$/),
  }),
  z.object({
    channel: z.literal('email'),
    change: z.boolean().optional(),
    account: z.string(),
    challenge: z.string().uuid(),
    expiresAt: z.number().optional(),
  }),
  z.object({
    channel: z.literal('telegram'),
    account: z.string(),
    challenge: z.string().regex(/^[\w-]{43}$/),
    botUrl: z.string().regex(/^https:\/\/t\.me\/[\w]+\?start=auth_[\w-]{43}$/),
    expiresAt: z.number(),
  }),
  z.object({
    channel: z.literal('discord'),
    account: z.string(),
    challenge: z.string().regex(/^[\w-]{43}$/),
    botUrl: z.string().refine(validDiscordUrl),
    expiresAt: z.number(),
  }),
  z.object({
    channel: z.literal('whatsapp'),
    account: z.string(),
    challenge: z.string().regex(/^[\w-]{43}$/),
    botUrl: z.string().refine(validWhatsAppUrl),
    expiresAt: z.number(),
  }),
]);

type Challenge = z.infer<typeof promptSchema>;
type VerifyEmail = (code: string, signal: AbortSignal) => Promise<boolean>;
export interface Approval {
  challenge: Challenge;
  complete: () => void;
  verifyEmail: VerifyEmail | undefined;
  cancel: () => void;
  signal: AbortSignal;
}

export class ApprovalCoordinator {
  readonly pending = signal<Approval | null>(null);
  private lifetime = new AbortController();

  reset() {
    this.lifetime.abort();
    this.lifetime = new AbortController();
  }

  scope(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
  }

  prompt(challenge: Challenge, parent?: AbortSignal, verifyEmail?: VerifyEmail): Promise<void> {
    parent = this.scope(parent);
    parent.throwIfAborted();
    this.pending.peek()?.cancel();
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      const clear = () => {
        parent.removeEventListener('abort', cancel);
        controller.abort();
        this.pending.value = null;
      };
      const cancel = () => {
        if (controller.signal.aborted) {
          return;
        }
        clear();
        reject(new DOMException('Action cancelled.', 'AbortError'));
      };
      parent.addEventListener('abort', cancel, { once: true });
      this.pending.value = {
        challenge,
        signal: controller.signal,
        cancel,
        verifyEmail,
        complete() {
          if (controller.signal.aborted) {
            return;
          }
          clear();
          resolve();
        },
      };
    });
  }
}

export const accountApprovals = new ApprovalCoordinator();
export const pendingApproval = accountApprovals.pending;
