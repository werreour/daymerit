import { discordSender } from './core/messenger.js';
import { discordId } from '../shared/discord-auth.js';
import { messengerRegistration, ownsGatewaySession } from './models/users.js';
import { shouldSendBotRateLimitNotice } from './use-cases/messaging/intake.js';
import type { DurableObjectState, DurableObjectStorage } from '@cloudflare/workers-types';
import { z } from 'zod';
import { isCurrentGeneration } from './models/preview.js';
import { queueGeneration } from './core/preview.js';
import { discordConfig } from './core/messenger.js';
import type { Env } from './core/types.js';
import { receiveDiscord } from './http/webhooks/discord.js';
import { DiscordClient, discordMessage } from './use-cases/bot/discord-client.js';
import { botText, telegramIntroductionCopy } from './use-cases/bot/language.js';
import { discordCopy } from './use-cases/bot/discord-copy.js';

const idle = 15 * 60_000;
const session = z.object({
  channel: discordId,
  senderId: z.string().regex(/^dc:[a-f0-9]{64}$/),
  account: z.string().min(1),
  generation: z.string().optional(),
  language: z.string(),
});
type Session = z.infer<typeof session> & { expires: number; since: number };
const messageSchema = z.object({
  guild_id: z.never().optional(),
  webhook_id: z.never().optional(),
  channel_id: discordId,
  id: discordId,
  timestamp: z.iso.datetime({ offset: true }),
  author: z.object({ id: discordId, bot: z.literal(false).optional() }),
  content: z.string(),
  attachments: z
    .array(
      z.object({
        url: z.string(),
        content_type: z.string().optional(),
        size: z.int(),
        duration_secs: z.number().optional(),
      }),
    )
    .default([]),
});
const frame = z.object({
  op: z.int(),
  t: z.string().nullish(),
  s: z.int().nullish(),
  d: z.unknown(),
});
const ready = z.object({
  session_id: z.string(),
  resume_gateway_url: z.string().regex(/^wss:\/\/(?:[a-z0-9-]+\.)*discord\.gg\/?$/),
  user: z.object({ id: discordId }),
});
type Resume = { url: string; session: string; seq: number };

function dm(data: z.infer<typeof messageSchema>) {
  const base = {
    discord: true,
    channel: data.channel_id,
    author: data.author.id,
    id: data.id,
    timestamp: Math.floor(Date.parse(data.timestamp) / 1000),
  };
  const voice = data.attachments[0];
  if (
    !data.content &&
    voice?.content_type?.startsWith('audio/') &&
    voice.size <= 6 * 1024 * 1024 &&
    (voice.duration_secs ?? 0) <= 180
  ) {
    return discordMessage.safeParse({ ...base, type: 'audio', audio: { id: voice.url } });
  }
  return discordMessage.safeParse({ ...base, type: 'text', text: { body: data.content } });
}

type GatewayState = Pick<DurableObjectState, 'waitUntil' | 'blockConcurrencyWhile'> & {
  storage: Pick<
    DurableObjectStorage,
    'list' | 'get' | 'put' | 'delete' | 'setAlarm' | 'deleteAlarm'
  >;
};
// One outbound socket per application. A connection is only useful while
// at least one signed /start or Resume session is active.
export class DiscordGateway {
  protected delivery = {
    ownsGatewaySession,
    receiveDiscord,
    messengerRegistration,
    shouldSendBotRateLimitNotice,
  };
  private readonly active = new Map<string, Session>();
  private failedSocket?: WebSocket | undefined;
  private socket?: WebSocket | undefined;
  private timer?: ReturnType<typeof setTimeout> | undefined;
  private deadline?: ReturnType<typeof setTimeout> | undefined;
  private resume?: Resume | undefined;
  private checkpoint?: Resume | undefined;
  private connected = false;
  private ack = true;
  private failures = 0;
  private serial = Promise.resolve();
  private readonly waiting = new Set<(ok: boolean) => void>();
  constructor(
    private readonly state: GatewayState,
    private readonly env: Env,
  ) {
    void state.blockConcurrencyWhile(async () => {
      const stored = await state.storage.list<Session>({ prefix: 'dm:' });
      for (const value of stored.values()) {
        if (
          env.DEPLOY_ENV !== 'preview' ||
          (env.PREVIEW_GENERATION && value.generation === env.PREVIEW_GENERATION)
        ) {
          this.active.set(value.channel, value);
        } else {
          await state.storage.delete(`dm:${value.channel}`);
        }
      }
      this.checkpoint = this.active.size ? await state.storage.get<Resume>('resume') : undefined;
      this.resume = this.checkpoint && { ...this.checkpoint };
    });
  }
  private async schedule() {
    if (!this.active.size && !this.waiting.size) {
      this.close();
      this.resume = undefined;
      this.checkpoint = undefined;
      this.failures = 0;
      await this.state.storage.delete('resume');
      await this.state.storage.deleteAlarm();
      return;
    }
    // The alarm also recovers a live session after a Worker restart.
    let wake =
      Date.now() + (this.socket ? 60000 : Math.min(60000, 5000 * 2 ** Math.min(4, this.failures)));
    for (const v of this.active.values()) {
      wake = Math.min(wake, v.expires);
    }
    await this.state.storage.setAlarm(wake);
  }
  private async save(value: Session) {
    this.active.set(value.channel, value);
    await this.state.storage.put(`dm:${value.channel}`, value);
  }
  async fetch(request: Request) {
    const config = discordConfig(this.env);
    if (!config || request.method !== 'POST') {
      return new Response(null, { status: 403 });
    }
    const data = session.parse(await request.json());
    // A failed start must not admit later DMs or send an idle notice.
    if (!this.connected) {
      if (!this.socket && this.failures) {
        return new Response(null, { status: 503 });
      }
      if (!this.socket) {
        this.connect(config.token, config.appId);
      }
      const result = new Promise<boolean>((resolve) => this.waiting.add(resolve));
      const ok = await result;
      if (!ok || !this.connected) {
        return new Response(null, { status: 503 });
      }
    }
    const now = Date.now();
    const current = this.active.get(data.channel);
    const since =
      current && current.expires > now && current.account === data.account ? current.since : now;
    await this.save({
      ...data,
      ...(this.env.PREVIEW_GENERATION ? { generation: this.env.PREVIEW_GENERATION } : {}),
      since,
      expires: now + idle,
    });
    await this.schedule();
    return new Response('OK');
  }
  private signal(ok: boolean) {
    clearTimeout(this.deadline);
    for (const done of this.waiting) {
      done(ok);
    }
    this.waiting.clear();
  }
  private close(code = 1000) {
    clearTimeout(this.timer);
    this.signal(false);
    const socket = this.socket;
    this.socket = undefined;
    this.connected = false;
    if (socket && socket.readyState < 2) {
      socket.close(code);
    }
  }
  private reconnect(socket: WebSocket, reset = false) {
    if (this.socket !== socket) {
      return;
    }
    if (reset) {
      this.resume = undefined;
      this.checkpoint = undefined;
      this.state.waitUntil(this.state.storage.delete('resume'));
    }
    // A normal close invalidates Discord's resumable session.
    this.close(4000);
    this.failures++;
    this.state.waitUntil(this.schedule());
  }
  private connect(token: string, appId: string) {
    const url = new URL(this.checkpoint?.url ?? 'wss://gateway.discord.gg');
    url.search = 'v=10&encoding=json';
    const socket = new WebSocket(url.href);
    this.socket = socket;
    this.ack = true;
    this.deadline = setTimeout(() => this.reconnect(socket, true), 12000);
    socket.addEventListener('close', (event) =>
      this.reconnect(socket, [4007, 4009].includes(event.code)),
    );
    socket.addEventListener('error', () => this.reconnect(socket));
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket || typeof event.data !== 'string') {
        return;
      }
      try {
        const packet = frame.parse(JSON.parse(event.data));
        this.packet(socket, packet, token, appId);
      } catch {
        this.reconnect(socket, true);
      }
    });
  }
  private heartbeat(socket: WebSocket, interval: number) {
    if (this.socket !== socket) {
      return;
    }
    if (!this.ack || socket.readyState !== 1) {
      this.reconnect(socket);
      return;
    }
    this.ack = false;
    socket.send(JSON.stringify({ op: 1, d: this.resume?.seq ?? null }));
    this.timer = setTimeout(() => this.heartbeat(socket, interval), interval);
  }
  private packet(socket: WebSocket, p: z.infer<typeof frame>, token: string, appId: string) {
    if (p.op === 10) {
      const { heartbeat_interval: interval } = z
        .object({ heartbeat_interval: z.int().positive() })
        .parse(p.d);
      this.timer = setTimeout(() => this.heartbeat(socket, interval), Math.random() * interval);
      // Heartbeats track packets received. A disconnect can race queue admission,
      // so resume only from the last dispatch we finished processing.
      this.resume = this.checkpoint && { ...this.checkpoint };
      const resume = this.resume;
      // DIRECT_MESSAGES only. Never subscribe to servers or privileged content.
      socket.send(
        JSON.stringify(
          resume
            ? { op: 6, d: { token, session_id: resume.session, seq: resume.seq } }
            : {
                op: 2,
                d: {
                  token,
                  intents: 1 << 12,
                  properties: { os: 'linux', browser: 'daymerit', device: 'daymerit' },
                },
              },
        ),
      );
    } else if (p.op === 11) {
      this.ack = true;
    } else if (p.op === 1) {
      socket.send(JSON.stringify({ op: 1, d: this.resume?.seq ?? null }));
    } else if (p.op === 7 || p.op === 9) {
      this.reconnect(socket, p.op === 9 && p.d !== true);
    } else if (p.op === 0 && typeof p.s === 'number') {
      if (p.t === 'READY') {
        const info = ready.parse(p.d);
        if (info.user.id !== appId) {
          this.reconnect(socket, true);
          return;
        }
        this.resume = { session: info.session_id, url: info.resume_gateway_url, seq: p.s };
      }
      if (!this.resume) {
        return;
      }
      this.resume.seq = p.s;
      if (p.t === 'READY' || p.t === 'RESUMED') {
        this.connected = true;
        this.failures = 0;
        this.signal(true);
      }
      const checkpoint = { ...this.resume };
      this.serial = this.serial
        .then(async () => {
          // Only advance the durable resume sequence after admission. A failed
          // queue handoff can be replayed safely using its Discord message ID.
          if (this.resume?.session !== checkpoint.session || this.failedSocket === socket) {
            return;
          }
          if (p.t === 'MESSAGE_CREATE') {
            await this.receive(p.d);
          }
          if (this.resume?.session === checkpoint.session) {
            await this.state.storage.put('resume', checkpoint);
            if (this.resume?.session === checkpoint.session) {
              this.checkpoint = checkpoint;
            }
          }
        })
        .catch(() => {
          console.error('Discord dispatch failed');
          this.failedSocket = socket;
          if (this.socket === socket) {
            this.resume = this.checkpoint && { ...this.checkpoint };
            this.reconnect(socket, !this.resume);
          }
        });
      this.state.waitUntil(this.serial);
    }
  }
  private async stillLinked(chat: Session) {
    if (this.env.DEPLOY_ENV === 'preview') {
      const active = await isCurrentGeneration(this.env, chat.generation ?? '');
      if (!active) {
        return false;
      }
    }
    const current = await this.delivery.messengerRegistration(this.env, chat.senderId);
    return (
      current?.accepted && this.delivery.ownsGatewaySession(this.env, current.id, chat.account)
    );
  }

  private async warn(
    config: NonNullable<ReturnType<typeof discordConfig>>,
    chat: Session,
    text: string,
  ) {
    const allowed = await this.delivery.shouldSendBotRateLimitNotice(
      this.env,
      'control',
      chat.senderId,
      10,
    );
    if (!allowed) {
      return;
    }
    const linked = await this.stillLinked(chat);
    if (!linked || this.active.get(chat.channel) !== chat) {
      return;
    }
    await new DiscordClient(config, chat.channel, fetch, async () => {}).text(text);
  }

  private async receive(raw: unknown) {
    const parsed = messageSchema.safeParse(raw);
    const config = discordConfig(this.env);
    if (!parsed.success || !config) {
      return;
    }
    const data = parsed.data;
    if (this.env.DEPLOY_ENV === 'preview' && data.author.id !== this.env.DISCORD_ADMIN_USER_ID) {
      return;
    }
    if (this.env.DEPLOY_ENV === 'preview') {
      const active = await isCurrentGeneration(this.env, queueGeneration(this.env));
      if (!active) {
        return;
      }
    }
    const senderId = await discordSender(config.appId, data.author.id);
    const current = this.active.get(data.channel_id);
    if (
      !current ||
      current.senderId !== senderId ||
      current.expires <= Date.now() ||
      Date.parse(data.timestamp) < current.since
    ) {
      return;
    }
    const message = dm(data);
    // A warning is best effort. Never stall the shared Gateway cursor on a failed DM.
    if (!message.success) {
      if (data.attachments[0]?.content_type?.startsWith('audio/')) {
        this.state.waitUntil(
          this.warn(config, current, telegramIntroductionCopy(current.language).audioFailed).catch(
            () => undefined,
          ),
        );
      }
      return;
    }
    // Pasting an approval code into a normal DM must never send it to the model.
    if (message.data.type === 'text' && /(?:^\/auth\b|dm_auth_)/i.test(message.data.text.body)) {
      this.state.waitUntil(
        this.warn(config, current, botText(current.language, 'authRequestInvalid')).catch(
          () => undefined,
        ),
      );
      return;
    }
    const accepted = await this.delivery.receiveDiscord(
      this.env,
      config,
      message.data,
      current.account,
    );
    if (this.active.get(current.channel) !== current) {
      return;
    }
    if (!accepted) {
      this.active.delete(current.channel);
      await this.state.storage.delete(`dm:${current.channel}`);
      await this.schedule();
      return;
    }
    await this.save({ ...current, expires: Date.now() + idle });
  }
  async alarm() {
    const config = discordConfig(this.env);
    const expired: Session[] = [];
    for (const [key, value] of this.active) {
      if (!config || value.expires <= Date.now()) {
        this.active.delete(key);
        expired.push(value);
      }
    }
    if (expired.length) {
      await this.state.storage.delete(expired.map((v) => `dm:${v.channel}`));
    }
    if (config && this.active.size && !this.socket) {
      this.connect(config.token, config.appId);
    }
    await this.schedule();
    if (config) {
      for (const chat of expired) {
        const linked = await this.stillLinked(chat).catch(() => {
          console.warn('Discord pause notice ownership check failed');
          return false;
        });
        if (!linked || this.active.has(chat.channel)) {
          continue;
        }
        const copy = discordCopy(chat.language);
        const client = new DiscordClient(config, chat.channel, fetch, async () => {});
        await client
          .buttons(copy.paused, [{ id: 'resume', title: copy.resume }])
          .catch(() => console.warn('Discord pause notice failed'));
      }
    }
  }
}
