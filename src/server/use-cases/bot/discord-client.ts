import type { MessageEntity } from 'grammy/types';
import { z } from 'zod';
import { sliceSafe } from '../../../shared/text.js';
import type { DiscordConfig } from '../../core/messenger.js';
import { hash } from '../../core/crypto.js';
import { telegramReply } from './telegram-reply.js';
import { statisticsPng } from './statistics-renderer.js';
import type { ChartDelivery } from './scoring-agent.js';

export const snowflake = z.string().regex(/^[1-9]\d{15,19}$/);
const base = z.object({
  discord: z.literal(true),
  id: snowflake,
  channel: snowflake,
  author: snowflake,
  timestamp: z.int(),
});
export const discordMessage = z.discriminatedUnion('type', [
  base.extend({
    type: z.literal('text'),
    text: z.object({ body: z.string().trim().min(1).max(4096) }),
  }),
  base.extend({ type: z.literal('audio'), audio: z.object({ id: z.url().max(2048) }) }),
]);
export type DiscordMessage = z.infer<typeof discordMessage>;
export async function discordSender(app: string, user: string) {
  return `dc:${await hash(`${app}:${user}`)}`;
}

export class DiscordError extends Error {
  constructor(readonly status: number) {
    super('Discord request failed.');
  }
}

function format(text: string, entities: MessageEntity[]) {
  const marks = new Map([
    ['bold', '**'],
    ['italic', '*'],
    ['code', '`'],
    ['strikethrough', '~~'],
  ]);
  const positions = new Map<number, string>();
  for (const e of entities) {
    const end = e.offset + e.length;
    const mark = marks.get(e.type);
    if (e.type === 'text_link' || mark || e.type === 'blockquote') {
      const left = e.type === 'text_link' ? '[' : (mark ?? '> ');
      const right = e.type === 'text_link' ? `](<${e.url}>)` : (mark ?? '');
      positions.set(e.offset, (positions.get(e.offset) ?? '') + left);
      positions.set(end, right + (positions.get(end) ?? ''));
    }
  }
  for (const [offset, mark] of [...positions].sort(([a], [b]) => b - a)) {
    text = text.slice(0, offset) + mark + text.slice(offset);
  }
  return text;
}

function split(body: string) {
  const chunks: string[] = [];
  while (body.length > 2000) {
    const head = sliceSafe(body, 2000);
    const space = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
    const end = space > 1000 ? space : head.length;
    chunks.push(body.slice(0, end));
    body = body.slice(end).trimStart();
  }
  if (body) {
    chunks.push(body);
  }
  return chunks;
}
function parts(body: string, links: string[], language: string) {
  return telegramReply(body, links, language).flatMap(({ text, entities }) =>
    split(format(text, entities)),
  );
}

export const discordApi = 'https://discord.com/api/v10';
export class DiscordClient {
  readonly format = format;
  constructor(
    private readonly config: Pick<DiscordConfig, 'token' | 'appId'>,
    private readonly channel: string,
    private readonly fetcher: typeof fetch,
    private readonly renew: () => Promise<void>,
    private readonly interactionToken?: string,
  ) {}
  private async send(payload: Record<string, unknown>, png?: Uint8Array) {
    await this.renew();
    const json = JSON.stringify({ ...payload, allowed_mentions: { parse: [] } });
    const form = new FormData();
    if (png) {
      form.set('payload_json', json);
      form.set('files[0]', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'daymerit.png');
    }
    const { interactionToken, config, channel, fetcher } = this;
    const path = interactionToken
      ? `webhooks/${config.appId}/${encodeURIComponent(interactionToken)}/messages/@original`
      : `channels/${channel}/messages`;
    const response = await fetcher(`${discordApi}/${path}`, {
      method: interactionToken ? 'PATCH' : 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        ...(!interactionToken ? { Authorization: `Bot ${config.token}` } : {}),
        ...(!png ? { 'Content-Type': 'application/json' } : {}),
      },
      body: png ? form : json,
    });
    await response.body?.cancel();
    if (!response.ok) {
      throw new DiscordError(response.status);
    }
  }
  async text(body: string) {
    for (const content of split(body)) {
      await this.send({ content });
    }
  }
  async buttons(content: string, buttons: { title: string; id: string }[]) {
    await this.send({
      content,
      components: [
        {
          type: 1,
          components: buttons.map(({ title, id }) => ({
            type: 2,
            style: /^(?:deny:|dm:(?:cancel|dismiss):)/.test(id) ? 2 : 1,
            label: title,
            custom_id: id,
          })),
        },
      ],
    });
  }
  typing(_id: string) {
    const { fetcher, config, channel } = this;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const refresh = () => {
      if (controller.signal.aborted) {
        return;
      }
      clearTimeout(timer);
      void fetcher(`${discordApi}/channels/${channel}/typing`, {
        method: 'POST',
        redirect: 'manual',
        headers: { Authorization: `Bot ${config.token}` },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
      })
        .then((r) => r.body?.cancel())
        .catch(() => undefined);
      timer = setTimeout(refresh, 8000);
    };
    return {
      refresh,
      start() {
        if (timer === undefined) {
          refresh();
        }
      },
      stop() {
        clearTimeout(timer);
        controller.abort();
      },
    };
  }
  async reply(body: string, links: string[], language: string, chart?: ChartDelivery) {
    const chunks = parts(body, links, language);
    if (chart && !chunks.length) {
      chunks.push('');
    }
    if (chart?.reflection) {
      chunks.push(...parts(chart.reflection, [], language));
    }
    for (const [index, content] of chunks.entries()) {
      if (chart && index < chart.sentParts) {
        continue;
      }
      const png = chart && index === 0 ? statisticsPng(chart.data, language) : null;
      if (png || content) {
        await this.send({ content }, png ?? undefined);
      }
      if (chart && index + 1 < chunks.length) {
        await chart.checkpoint(index + 1);
      }
    }
  }
}
