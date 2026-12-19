import { readQueued } from './queued.js';
import { discordSender } from '../../core/messenger.js';
import { discordId } from '../../../shared/discord-auth.js';
import { messengerDeliveryId } from '../../models/deliveries.js';
import { z } from 'zod';
import { DEFAULT_PUBLIC_URL, infoOrigin } from '../../../shared/config.js';
import { normalizeLanguage } from '../../../shared/i18n/languages.js';
import { HttpError } from '../../../shared/errors.js';
import { readBoundedBytes } from '../../../shared/bytes.js';
import { timestamp } from '../../core/clock.js';
import { discordConfig, type DiscordConfig } from '../../core/messenger.js';
import type { Env } from '../../core/types.js';
import {
  acceptMessengerRegistration,
  messengerRegistration,
  ownsGatewaySession,
  findUser,
} from '../../models/users.js';
import { SCORING_LIFETIME, type PendingScoring } from '../../models/scoring-work.js';
import { claimDeliveryLease } from '../../models/deliveries.js';
import { accountButton, accountReply, sendCommand } from '../../use-cases/bot/account-commands.js';
import { botText } from '../../use-cases/bot/language.js';
import {
  DiscordClient,
  discordMessage,
  type DiscordMessage,
} from '../../use-cases/bot/discord-client.js';
import { discordCopy } from '../../use-cases/bot/discord-copy.js';
import { admitBotUpdateRateLimit } from '../../use-cases/messaging/intake.js';
import { execute, receiveDirect } from './direct.js';

const dm = z.object({
  id: discordId,
  application_id: discordId,
  token: z.string().regex(/^[\w.+=/-]{1,512}$/),
  guild_id: z.never().optional(),
  context: z.literal(1).optional(),
  channel: z.object({ id: discordId, type: z.literal(1) }),
  user: z.object({ id: discordId, bot: z.literal(false).optional() }),
  locale: z.string().optional(),
});
const command = z.object({ name: z.enum(['start', 'unlink', 'merge']) });
const click = z.object({
  custom_id: z.union([z.enum(['resume', 'agree']), z.string().regex(accountButton)]),
  component_type: z.literal(2),
});
const interaction = z.discriminatedUnion('type', [
  dm.extend({ type: z.literal(2), data: command }),
  dm.extend({ type: z.literal(3), data: click }),
]);
type Interaction = z.infer<typeof interaction>;

function hex(raw: string) {
  return Uint8Array.from(raw.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
async function verified(request: Request, config: DiscordConfig) {
  const signature = request.headers.get('x-signature-ed25519');
  const time = request.headers.get('x-signature-timestamp');
  if (
    !request.body ||
    !signature ||
    !/^[a-f\d]{128}$/i.test(signature) ||
    !time ||
    !/^\d{10}$/.test(time) ||
    Math.abs(timestamp() - Number(time)) > 300
  ) {
    return null;
  }
  const body = await readBoundedBytes(
    request.body.getReader(),
    65536,
    () => new HttpError('Too large', 413),
  );
  const key = await crypto.subtle.importKey('raw', hex(config.publicKey), 'Ed25519', false, [
    'verify',
  ]);
  const bytes = new Uint8Array(body.length + time.length);
  bytes.set(new TextEncoder().encode(time));
  bytes.set(body, time.length);
  const valid = await crypto.subtle.verify('Ed25519', key, hex(signature), bytes);
  if (!valid) {
    return null;
  }
  try {
    return z
      .object({
        application_id: z.literal(config.appId),
        type: z.int(),
        locale: z.string().optional(),
      })
      .passthrough()
      .parse(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return null;
  }
}

async function startChat(
  env: Env,
  config: DiscordConfig,
  event: Interaction,
  senderId: string,
  client: DiscordClient,
) {
  const preferred = normalizeLanguage(event.locale?.split('-')[0]);
  const input = event.type === 2 ? `/${event.data.name}` : event.data.custom_id;
  if (input === '/unlink' || input === '/merge' || accountButton.test(input)) {
    return sendCommand(client, await accountReply(env, senderId, input, preferred));
  }
  const current = await messengerRegistration(env, senderId);
  if (!current?.accepted && event.type === 3 && event.data.custom_id === 'agree') {
    await acceptMessengerRegistration(env, senderId, preferred);
  }
  const account = current?.accepted ? current : await messengerRegistration(env, senderId);
  if (!account?.accepted) {
    const site = infoOrigin(env.PUBLIC_URL || DEFAULT_PUBLIC_URL, env.INFO_URL);
    const body = [
      botText(preferred, 'agreement'),
      new URL('/terms', site).href,
      new URL('/privacy', site).href,
    ].join('\n\n');
    await client.buttons(body, [{ id: 'agree', title: botText(preferred, 'acceptTerms') }]);
    return;
  }
  const user = await findUser(env, account.id, true);
  const language = user?.language ?? preferred;
  const stub = config.gateway.get(config.gateway.idFromName(config.appId));
  const response = await stub.fetch('https://gateway/start', {
    method: 'POST',
    body: JSON.stringify({
      senderId,
      channel: event.channel.id,
      language,
      account: account.id,
    }),
  });
  if (!response.ok) {
    throw Error('Discord Gateway unavailable');
  }
  await client.text(discordCopy(language).ready);
}

async function handle(env: Env, config: DiscordConfig, event: Interaction, fetcher: typeof fetch) {
  const senderId = await discordSender(config.appId, event.user.id);
  const id = await messengerDeliveryId(env, 'discord', `discord:${config.appId}`, event.id);
  const claim = await claimDeliveryLease(env.DB, id);
  if ('outcome' in claim) {
    return;
  }
  const { lease } = claim;
  const client = new DiscordClient(
    config,
    event.channel.id,
    fetcher,
    () => lease.renew(),
    event.token,
  );
  try {
    const limit = await admitBotUpdateRateLimit(env, id, lease.attempt, 'control', senderId);
    if (limit.status === 'lease_lost') {
      return;
    }
    if (limit.status === 'rate_limited') {
      await client.text(botText(event.locale?.split('-')[0], 'rateLimited'));
    } else {
      await startChat(env, config, event, senderId, client);
    }
    await lease.complete();
  } catch {
    await client.text(botText(event.locale?.split('-')[0], 'requestFailed')).catch(() => undefined);
    await lease.release(true);
  }
}

export async function discordInteraction(
  request: Request,
  env: Env,
  waitUntil?: (task: Promise<void>) => void,
  fetcher: typeof fetch = fetch,
) {
  const config = discordConfig(env);
  if (!config) {
    return new Response(null, { status: 503 });
  }
  const body = await verified(request, config);
  if (!body) {
    return new Response(null, { status: 401 });
  }
  if (body.type === 1) {
    return Response.json({ type: 1 });
  }
  const parsed = interaction.safeParse(body);
  if (
    !parsed.success ||
    (env.DEPLOY_ENV === 'preview' && env.DISCORD_ADMIN_USER_ID !== parsed.data.user.id)
  ) {
    const language = normalizeLanguage(body.locale?.split('-')[0]);
    return Response.json({
      type: 4,
      data: { content: discordCopy(language).privateChat, flags: 64 },
    });
  }
  // Acknowledge within Discord's three seconds. Only the deferred reply uses the interaction token.
  const task = handle(env, config, parsed.data, fetcher).catch(() =>
    console.error('Discord interaction failed'),
  );
  if (waitUntil) {
    waitUntil(task);
  } else {
    await task;
  }
  return Response.json({ type: 5 });
}

export async function receiveDiscord(
  env: Env,
  config: DiscordConfig,
  message: DiscordMessage,
  owner: string,
  fetcher: typeof fetch = fetch,
) {
  if (env.DEPLOY_ENV === 'preview' && message.author !== env.DISCORD_ADMIN_USER_ID) {
    return false;
  }
  const senderId = await discordSender(config.appId, message.author);
  const current = await messengerRegistration(env, senderId);
  if (!current?.accepted) {
    return false;
  }
  const authorized = await ownsGatewaySession(env, current.id, owner);
  if (!authorized) {
    return false;
  }
  const id = await messengerDeliveryId(env, 'discord', `discord:${config.appId}`, message.id);
  return receiveDirect(
    { channel: 'discord', env, config, message, senderId, id, address: message.channel, fetcher },
    { id: current.id, accepted: true },
  );
}
const queued = z.object({
  update_id: z.union([z.int().negative(), z.string()]),
  message: discordMessage,
});
export async function consumeDiscord(env: Env, work: PendingScoring, fetcher: typeof fetch) {
  const config = discordConfig(env);
  if (!config) {
    // Settle disabled-channel jobs so they cannot stall the account's other messengers.
    return true;
  }
  const item = readQueued(queued, work.payload);
  if (!item) {
    return true;
  }
  const { message } = item;
  const senderId = await discordSender(config.appId, message.author);
  if (
    (env.DEPLOY_ENV === 'preview' && message.author !== env.DISCORD_ADMIN_USER_ID) ||
    String(item.update_id) !== work.delivery_id ||
    senderId !== work.sender_id ||
    timestamp() - message.timestamp >= SCORING_LIFETIME
  ) {
    return true;
  }
  return execute(
    {
      channel: 'discord',
      env,
      config,
      message,
      senderId,
      id: work.delivery_id,
      address: message.channel,
      fetcher,
    },
    work,
  );
}
