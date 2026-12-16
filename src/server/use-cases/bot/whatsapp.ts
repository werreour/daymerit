import { approval } from './direct.js';
import { z } from 'zod';
import { looksLikeWhatsAppAuth, whatsappChallenge } from '../../../shared/whatsapp-auth.js';
import { DEFAULT_PUBLIC_URL } from '../../../shared/config.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import type { WhatsAppConfig } from '../../core/messenger.js';
import { acceptTelegramRegistration } from '../../models/users.js';
import { botText } from './language.js';
import type { WhatsAppClient } from './whatsapp-client.js';

const base = z.object({
  id: z.string().min(1).max(512),
  timestamp: z.string().regex(/^\d{10}$/),
  from: z
    .string()
    .regex(/^[1-9]\d{5,19}$/)
    .optional(),
  from_user_id: z
    .string()
    .regex(/^[A-Z]{2}\.[a-zA-Z0-9]{1,128}$/)
    .optional(),
  group_id: z.never().optional(),
});
export const incoming = z
  .discriminatedUnion('type', [
    base.extend({
      type: z.literal('text'),
      text: z.object({ body: z.string().trim().min(1).max(4096) }),
    }),
    base.extend({
      type: z.literal('audio'),
      audio: z.object({ id: z.string().regex(/^\d{1,40}$/) }),
    }),
    base.extend({
      type: z.literal('interactive'),
      interactive: z.object({
        type: z.literal('button_reply'),
        button_reply: z.object({ id: z.string().max(256) }),
      }),
    }),
  ])
  .refine((m) => Boolean(m.from_user_id || m.from));
export type Incoming = z.infer<typeof incoming>;
export async function identity(config: WhatsAppConfig, message: Incoming) {
  // The sandbox allowlist checks phone numbers. Use the signed sender number for
  // delivery when supplied, while keeping the stable business-scoped identity.
  const identityKey = message.from_user_id ?? message.from;
  if (!identityKey) {
    throw Error('Missing sender');
  }
  const senderId = `wa:${await hash(`${config.businessId}:${identityKey}`)}`;
  return { address: message.from ?? identityKey, senderId };
}

export interface WhatsAppTurn {
  env: Env;
  config: WhatsAppConfig;
  message: Incoming;
  senderId: string;
  client: WhatsAppClient;
  renew: () => Promise<void>;
  fetcher: typeof fetch;
}
export function isControl(
  message: Incoming | { type: 'text'; text: { body: string } } | { type: 'audio' },
) {
  return (
    message.type === 'interactive' ||
    (message.type === 'text' &&
      (/^(?:\/start|\/help)$/i.test(message.text.body) || looksLikeWhatsAppAuth(message.text.body)))
  );
}
function adapt(copy: string) {
  return copy.replaceAll('Telegram', 'WhatsApp');
}

async function termsId(turn: WhatsAppTurn, expires: number) {
  const digest = await hash(`wa-terms:${turn.senderId}:${expires}:${turn.config.secret}`);
  return `terms:${expires}:${digest}`;
}
export async function handleControl(turn: WhatsAppTurn, language?: string) {
  const { env, message, client, senderId } = turn;
  if (message.type === 'text' && looksLikeWhatsAppAuth(message.text.body)) {
    const challenge = whatsappChallenge(message.text.body);
    if (!challenge) {
      await client.text(adapt(botText(language, 'authRequestInvalid')));
      return;
    }
    return approval(turn, challenge);
  }
  const button = message.type === 'interactive' ? message.interactive.button_reply.id : '';
  const decision = button.match(/^(approve|deny):([\w-]{43})$/);
  if (decision?.[2]) {
    return approval(turn, decision[2], decision[1]);
  }
  const expires = Number(button.match(/^terms:(\d{10}):[a-f0-9]{64}$/)?.[1]);
  if (!language && expires > timestamp()) {
    const expected = await termsId(turn, expires);
    if (sameSecret(expected, button)) {
      await turn.renew();
      await acceptTelegramRegistration(env, senderId, 'en');
      language = 'en';
    }
  }
  if (!language) {
    const site = env.PUBLIC_URL || DEFAULT_PUBLIC_URL;
    const body = [
      botText('en', 'agreement'),
      new URL('/terms', site).href,
      new URL('/privacy', site).href,
    ].join('\n\n');
    await client.buttons(body, [{ title: 'I agree', id: await termsId(turn, timestamp() + 600) }]);
    return;
  }
  await client.text(adapt(botText(language, 'activityHelp')));
}
