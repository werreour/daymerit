import type { MessageEntity } from 'grammy/types';
import { z } from 'zod';
import type { DirectClient } from '../messenger.js';
import { downloadAudio } from './media.js';
import { typingIndicator } from '../typing.js';
import type { WhatsAppConfig } from '../../core/messenger.js';
import { discardBody, providerRequest, readJson } from '../http.js';
import { graph } from './graph.js';

export class WhatsAppError extends Error {
  constructor(
    readonly status: number,
    readonly code?: number,
  ) {
    super('WhatsApp request failed.');
  }
}
// Graph errors can echo user and credential data. Only retain the numeric code.
async function graphErrorCode(response: Response) {
  try {
    const payload = await readJson(response, 16_384, () => new WhatsAppError(502));
    const { error } = z.object({ error: z.object({ code: z.int() }) }).parse(payload);
    return error.code;
  } catch {
    return undefined;
  }
}

const marks = new Map([
  ['bold', '*'],
  ['italic', '_'],
  ['strikethrough', '~'],
  ['code', '```'],
]);
function whatsappText(text: string, entities: MessageEntity[]) {
  const markers = new Map<number, string>();
  for (const entity of entities) {
    const { offset, length, type } = entity;
    const mark = marks.get(type);
    const end = offset + length;
    if (type === 'text_link') {
      markers.set(end, `${markers.get(end) ?? ''} (${entity.url})`);
    } else if (type === 'blockquote') {
      markers.set(offset, `${markers.get(offset) ?? ''}> `);
    } else if (mark) {
      markers.set(offset, (markers.get(offset) ?? '') + mark);
      markers.set(end, mark + (markers.get(end) ?? ''));
    }
  }
  for (const [position, marker] of [...markers].sort(([a], [b]) => b - a)) {
    text = text.slice(0, position) + marker + text.slice(position);
  }
  return text;
}

export class WhatsAppClient implements DirectClient {
  readonly textLimit = 4096;
  readonly captionLimit = 1024;
  downloadAudio(id: string) {
    return downloadAudio(this.config, id, this.fetcher, this.renew);
  }
  readonly format = whatsappText;
  constructor(
    private readonly config: Pick<WhatsAppConfig, 'token' | 'phoneId'>,
    private readonly address: string,
    private readonly fetcher: typeof fetch,
    private readonly renew: () => Promise<void>,
  ) {}
  private async post(data: Record<string, unknown> | FormData, signal?: AbortSignal) {
    if (!signal) {
      await this.renew();
    }
    const media = data instanceof FormData;
    const recipient = this.address.includes('.')
      ? { recipient: this.address }
      : { to: this.address };
    const body = media
      ? data
      : JSON.stringify({
          messaging_product: 'whatsapp',
          ...('status' in data ? {} : recipient),
          ...data,
        });
    const { fetcher } = this;
    const result = await providerRequest(
      fetcher,
      `${graph}/${this.config.phoneId}/${media ? 'media' : 'messages'}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          ...(!media ? { 'Content-Type': 'application/json' } : {}),
        },
        body,
        signal: signal ?? AbortSignal.timeout(20000),
      },
    );
    if (!result.ok) {
      throw new WhatsAppError(result.status, await graphErrorCode(result));
    }
    if (!media) {
      await discardBody(result);
      return '';
    }
    const payload = await readJson(result, 16_384, () => new WhatsAppError(502));
    return z.object({ id: z.string().regex(/^\d+$/) }).parse(payload).id;
  }
  async text(body: string) {
    await this.post({ type: 'text', text: { body, preview_url: false } });
  }
  async buttons(body: string, buttons: { id: string; title: string }[]) {
    await this.post({
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        action: { buttons: buttons.map((reply) => ({ type: 'reply', reply })) },
      },
    });
  }
  async languageMenu(rows: { id: string; title: string }[]) {
    await this.post({
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: rows.map((row) => row.title).join(' · ') },
        action: { button: '🌐 Language', sections: [{ rows }] },
      },
    });
  }
  typing(messageId: string) {
    // Meta clears the indicator on reply or after 25 seconds.
    return typingIndicator(20000, async (stop) => {
      const signal = AbortSignal.any([stop, AbortSignal.timeout(3000)]);
      try {
        await this.post(
          { status: 'read', message_id: messageId, typing_indicator: { type: 'text' } },
          signal,
        );
      } catch (error) {
        if (error instanceof WhatsAppError) {
          console.warn('WhatsApp typing rejected', { status: error.status, code: error.code });
        } else if (!stop.aborted) {
          console.warn('WhatsApp typing unavailable', { timeout: signal.aborted });
        }
      }
    });
  }
  async photo(png: Uint8Array, caption: string) {
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', 'image/png');
    form.set('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'daymerit.png');
    try {
      const id = await this.post(form);
      await this.post({ type: 'image', image: { id, ...(caption ? { caption } : {}) } });
      return true;
    } catch (error) {
      if (error instanceof WhatsAppError && error.status === 400) {
        return false;
      }
      throw error;
    }
  }
}
