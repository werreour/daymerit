import { whatsappSender } from '../../core/messenger.js';
import {
  languages,
  SUPPORTED_LANGUAGES,
  isSupportedLanguage,
  type LanguageCode,
} from '../../../shared/i18n/languages.js';
import { accountButton, accountCommand, accountReply, sendCommand } from './account-commands.js';
import { linkCopy } from '../../../shared/i18n/bot-links.js';
import { approval } from './direct.js';
import { z } from 'zod';
import {
  looksLikeWhatsAppAuth,
  whatsappChallenge,
  whatsappGreetingLanguage,
} from '../../../shared/whatsapp-auth.js';
import { DEFAULT_PUBLIC_URL, infoOrigin } from '../../../shared/config.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import type { WhatsAppConfig } from '../../core/messenger.js';
import { acceptMessengerRegistration } from '../../models/users.js';
import { botText } from '../../i18n/bot.js';
import type { WhatsAppClient } from '../../integrations/whatsapp/client.js';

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
      interactive: z.discriminatedUnion('type', [
        z.object({
          type: z.literal('button_reply'),
          button_reply: z.object({ id: z.string().max(256) }),
        }),
        z.object({
          type: z.literal('list_reply'),
          list_reply: z.object({ id: z.enum(SUPPORTED_LANGUAGES) }),
        }),
      ]),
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
  const senderId = await whatsappSender(config.businessId, identityKey);
  return { address: message.from ?? identityKey, senderId };
}

interface WhatsAppTurn {
  env: Env;
  config: WhatsAppConfig;
  message: Incoming;
  senderId: string;
  client: WhatsAppClient;
  renew: () => Promise<void>;
}
export function isControl(
  message: Incoming | { type: 'text'; text: { body: string } } | { type: 'audio' },
) {
  return (
    message.type === 'interactive' ||
    (message.type === 'text' &&
      (accountCommand.test(message.text.body) ||
        /^(?:\/start|\/help)$/i.test(message.text.body) ||
        looksLikeWhatsAppAuth(message.text.body)))
  );
}
function adapt(copy: string) {
  return copy.replaceAll('Telegram', 'WhatsApp');
}

async function termsId(turn: WhatsAppTurn, expires: number, language: LanguageCode) {
  // Preserve outstanding English consents. Bind every other choice to its signature.
  const scope = language === 'en' ? 'terms' : `terms:${language}`;
  const digest = await hash(`wa-${scope}:${turn.senderId}:${expires}:${turn.config.secret}`);
  return `${scope}:${expires}:${digest}`;
}
async function registration(turn: WhatsAppTurn, button: string) {
  if (button === 'language') {
    await turn.client.languageMenu(
      SUPPORTED_LANGUAGES.map((id) => ({ id, title: languages[id]?.[0] ?? id })),
    );
    return;
  }
  const match = button.match(/^terms:(?:([a-z]{2}):)?(\d{10}):[a-f0-9]{64}$/);
  const expires = Number(match?.[2]);
  const language = isSupportedLanguage(match?.[1]) ? match[1] : 'en';
  if (expires > timestamp()) {
    const expected = await termsId(turn, expires, language);
    if (sameSecret(expected, button)) {
      await turn.renew();
      await acceptMessengerRegistration(turn.env, turn.senderId, language);
      return language;
    }
  }
  const choice = turn.message.type === 'interactive' ? turn.message.interactive : undefined;
  const locale = choice?.type === 'list_reply' ? choice.list_reply.id : language;
  const site = infoOrigin(turn.env.PUBLIC_URL || DEFAULT_PUBLIC_URL, turn.env.INFO_URL);
  const body = [
    botText(locale, 'agreement'),
    new URL('/terms', site).href,
    new URL('/privacy', site).href,
  ].join('\n\n');
  await turn.client.buttons(body, [
    {
      title: botText(locale, 'acceptTermsShort'),
      id: await termsId(turn, timestamp() + 600, locale),
    },
    { title: '🌐 Language', id: 'language' },
  ]);
}
export async function handleControl(turn: WhatsAppTurn, language?: string) {
  // Commands and sign-in prompts bypass the scoring queue and its typing loop.
  const typing = turn.client.typing(turn.message.id);
  try {
    typing.start();
    await respondToControl(turn, language);
  } finally {
    typing.stop();
  }
}

async function respondToControl(turn: WhatsAppTurn, language?: string) {
  const { message, client } = turn;
  if (message.type === 'text' && looksLikeWhatsAppAuth(message.text.body)) {
    // Invalid or expired codes have no request metadata to supply the UI language.
    const locale = whatsappGreetingLanguage(message.text.body) ?? language;
    const challenge = whatsappChallenge(message.text.body);
    if (!challenge) {
      await client.text(adapt(botText(locale, 'authRequestInvalid')));
      return;
    }
    return approval(turn, challenge, undefined, locale);
  }
  const button =
    message.type === 'interactive' && message.interactive.type === 'button_reply'
      ? message.interactive.button_reply.id
      : '';
  const command = message.type === 'text' ? message.text.body : button;
  if ((message.type === 'text' && accountCommand.test(command)) || accountButton.test(button)) {
    return sendCommand(client, await accountReply(turn.env, turn.senderId, command, language));
  }
  const decision = button.match(/^(approve|deny):([\w-]{43})$/);
  if (decision?.[2]) {
    return approval(turn, decision[2], decision[1], language);
  }
  const locale = language ?? (await registration(turn, button));
  if (locale) {
    await client.text(`${adapt(botText(locale, 'activityHelp'))}\n\n${linkCopy(locale).hint}`);
  }
}
