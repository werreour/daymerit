import { signal } from '@preact/signals';
import { z } from 'zod';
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

export const pendingApproval = signal<Approval | null>(null);

export function promptForApproval(
  challenge: Challenge,
  parent?: AbortSignal,
  verifyEmail?: VerifyEmail,
): Promise<void> {
  parent?.throwIfAborted();
  pendingApproval.peek()?.cancel();
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const clear = () => {
      parent?.removeEventListener('abort', cancel);
      controller.abort();
      pendingApproval.value = null;
    };
    const cancel = () => {
      if (controller.signal.aborted) {
        return;
      }
      clear();
      reject(new DOMException('Action cancelled.', 'AbortError'));
    };
    parent?.addEventListener('abort', cancel, { once: true });
    pendingApproval.value = {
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
