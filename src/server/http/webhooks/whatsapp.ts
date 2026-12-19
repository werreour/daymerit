import { readQueued } from './queued.js';
import { messengerDeliveryId } from '../../models/deliveries.js';
import { z } from 'zod';
import { HttpError } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { whatsappConfig, type WhatsAppConfig } from '../../core/messenger.js';
import type { Env } from '../../core/types.js';
import { readBoundedBytes } from '../../../shared/bytes.js';
import { SCORING_LIFETIME, type PendingScoring } from '../../models/scoring-work.js';
import { identity, incoming, type Incoming } from '../../use-cases/bot/whatsapp.js';
import { execute, receiveDirect } from './direct.js';
const envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        id: z.string(),
        changes: z.array(z.object({ field: z.string(), value: z.unknown() })).max(100),
      }),
    )
    .max(100),
});
const messages = z.object({
  messaging_product: z.literal('whatsapp'),
  metadata: z.object({ phone_number_id: z.string() }),
  messages: z.array(z.unknown()).max(100).default([]),
  statuses: z.array(z.unknown()).max(100).default([]),
});
const failedDelivery = z.object({
  status: z.literal('failed'),
  errors: z
    .array(z.object({ code: z.int() }))
    .max(20)
    .optional(),
});

async function signedRequest(request: Request, config: WhatsAppConfig) {
  const signature = request.headers
    .get('x-hub-signature-256')
    ?.match(/^sha256=([a-f0-9]{64})$/)?.[1];
  if (!signature || !request.body) {
    return null;
  }
  const bytes = await readBoundedBytes(
    request.body.getReader(),
    256000,
    () => new HttpError('Too large', 413),
  );
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(config.secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const sig = Uint8Array.from(signature.match(/../g) ?? [], (s) => Number.parseInt(s, 16));
  const valid = await crypto.subtle.verify('HMAC', key, sig, new Uint8Array(bytes));
  if (!valid) {
    return null;
  }
  try {
    return envelope.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    throw new HttpError('Invalid WhatsApp request.', 400);
  }
}

function accepted(config: WhatsAppConfig, message: Incoming) {
  if (config.previewPhones && !config.previewPhones.includes(message.from ?? '')) {
    return false;
  }
  const age = timestamp() - Number(message.timestamp);
  return age >= -60 && age < SCORING_LIFETIME;
}
async function receive(env: Env, config: WhatsAppConfig, message: Incoming, fetcher: typeof fetch) {
  const { senderId, address } = await identity(config, message);
  const id = await messengerDeliveryId(env, 'whatsapp', config.businessId, message.id);
  const delivery = {
    channel: 'whatsapp' as const,
    env,
    config,
    message,
    senderId,
    address,
    id,
    fetcher,
  };
  return receiveDirect(delivery);
}

function reportFailures(statuses: unknown[]) {
  // A successful Graph request can still fail asynchronously. Never log the
  // callback body, which contains recipient IDs and error details.
  for (const raw of statuses) {
    const failed = failedDelivery.safeParse(raw);
    if (failed.success) {
      console.warn('WhatsApp delivery rejected', {
        codes: failed.data.errors?.map((e) => e.code),
      });
    }
  }
}

function* extractMessages(body: z.infer<typeof envelope>, config: WhatsAppConfig) {
  for (const entry of body.entry) {
    if (entry.id !== config.businessId) {
      continue;
    }
    for (const change of entry.changes) {
      const value = messages.safeParse(change.value);
      if (
        change.field !== 'messages' ||
        !value.success ||
        value.data.metadata.phone_number_id !== config.phoneId
      ) {
        continue;
      }
      reportFailures(value.data.statuses);
      yield* value.data.messages;
    }
  }
}

export async function whatsappWebhook(request: Request, env: Env, fetcher: typeof fetch = fetch) {
  const config = whatsappConfig(env);
  if (!config) {
    return new Response(null, { status: 503 });
  }
  if (request.method === 'GET') {
    const q = new URL(request.url).searchParams;
    const challenge = q.get('hub.challenge');
    const expected = await hash(config.verify);
    const received = await hash(q.get('hub.verify_token') ?? '');
    if (
      q.get('hub.mode') !== 'subscribe' ||
      !challenge ||
      challenge.length > 256 ||
      !sameSecret(expected, received)
    ) {
      return new Response(null, { status: 403 });
    }
    return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } });
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405 });
  }
  const body = await signedRequest(request, config);
  if (!body) {
    return new Response(null, { status: 403 });
  }
  for (const raw of extractMessages(body, config)) {
    const event = incoming.safeParse(raw);
    if (!event.success || !accepted(config, event.data)) {
      continue;
    }
    const done = await receive(env, config, event.data, fetcher);
    if (!done) {
      return new Response(null, { status: 503 });
    }
  }
  return new Response('OK');
}

const queued = z.object({
  update_id: z.union([z.int().negative(), z.string()]),
  message: incoming,
});
export async function consumeWhatsApp(env: Env, work: PendingScoring, fetcher: typeof fetch) {
  const config = whatsappConfig(env);
  if (!config) {
    // Settle disabled-channel jobs so they cannot stall the account's other messengers.
    return true;
  }
  const item = readQueued(queued, work.payload);
  if (!item) {
    return true;
  }
  const { message } = item;
  const { senderId, address } = await identity(config, message);
  if (
    String(item.update_id) !== work.delivery_id ||
    senderId !== work.sender_id ||
    !accepted(config, message)
  ) {
    return true;
  }
  return execute(
    { channel: 'whatsapp', env, config, message, senderId, address, id: work.delivery_id, fetcher },
    work,
  );
}
