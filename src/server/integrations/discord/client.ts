import type { MessageEntity } from 'grammy/types';
import { z } from 'zod';
import type { DirectClient } from '../messenger.js';
import { downloadAudio } from './media.js';
import { splitText } from '../split-text.js';
import { typingIndicator } from '../typing.js';
import type { DiscordConfig } from '../../core/messenger.js';
import { discordId } from '../../../shared/discord-auth.js';
import { discardBody, providerRequest } from '../http.js';

const base = z.object({
  discord: z.literal(true),
  id: discordId,
  channel: discordId,
  author: discordId,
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
export class DiscordError extends Error {
  constructor(readonly status: number) {
    super('Discord request failed.');
  }
}

function literal(text: string) {
  return text.replace(/[\\[\]()<>*_~`|]/g, '\\$&');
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
  // Entity offsets refer to the unescaped UTF-16 string.
  let start = 0;
  let result = '';
  for (const [offset, mark] of [...positions].sort(([a], [b]) => a - b)) {
    result += literal(text.slice(start, offset)) + mark;
    start = offset;
  }
  return result + literal(text.slice(start));
}

const discordApi = 'https://discord.com/api/v10';
export class DiscordClient implements DirectClient {
  readonly textLimit = 2000;
  readonly captionLimit = 2000;
  downloadAudio(id: string) {
    return downloadAudio(id, this.fetcher, this.renew);
  }
  async photo(png: Uint8Array, caption: string) {
    await this.send({ content: caption }, png);
    return true;
  }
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
    const json = JSON.stringify({ ...payload, flags: 4, allowed_mentions: { parse: [] } });
    const form = new FormData();
    if (png) {
      form.set('payload_json', json);
      form.set('files[0]', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'daymerit.png');
    }
    const { interactionToken, config, channel, fetcher } = this;
    const path = interactionToken
      ? `webhooks/${config.appId}/${encodeURIComponent(interactionToken)}/messages/@original`
      : `channels/${channel}/messages`;
    const response = await providerRequest(fetcher, `${discordApi}/${path}`, {
      method: interactionToken ? 'PATCH' : 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        ...(!interactionToken ? { Authorization: `Bot ${config.token}` } : {}),
        ...(!png ? { 'Content-Type': 'application/json' } : {}),
      },
      body: png ? form : json,
    });
    await discardBody(response);
    if (!response.ok) {
      throw new DiscordError(response.status);
    }
  }
  async text(body: string) {
    for (const content of splitText(body, this.textLimit)) {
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
    return typingIndicator(8000, async (signal) => {
      const result = await providerRequest(fetcher, `${discordApi}/channels/${channel}/typing`, {
        method: 'POST',
        headers: { Authorization: `Bot ${config.token}` },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      await discardBody(result);
    });
  }
}
