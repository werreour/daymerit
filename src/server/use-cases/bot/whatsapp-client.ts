import type { MessageEntity } from 'grammy/types';
import { z } from 'zod';
import { sliceSafe } from '../../../shared/text.js';
import type { WhatsAppConfig } from '../../core/messenger.js';
import { readBoundedBytes } from '../../core/bytes.js';
import { telegramReply } from './telegram-reply.js';
import { statisticsPng } from './statistics-renderer.js';
import type { ChartDelivery } from './scoring-agent.js';

export const graph = 'https://graph.facebook.com/v27.0';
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
  if (!response.body) {
    return undefined;
  }
  try {
    const bytes = await readBoundedBytes(
      response.body.getReader(),
      16384,
      () => new WhatsAppError(502),
    );
    const { error } = z
      .object({ error: z.object({ code: z.int() }) })
      .parse(JSON.parse(new TextDecoder().decode(bytes)));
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
export function whatsappText(text: string, entities: MessageEntity[]) {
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

function parts(text: string, links: string[], language: string, photo = false) {
  return telegramReply(text, links, language, photo).flatMap(({ text, entities }) => {
    const chunks: string[] = [];
    let body = whatsappText(text, entities);
    while (body.length > 4096) {
      const head = sliceSafe(body, 4096);
      const n = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
      const split = n > 2048 ? n : head.length;
      chunks.push(body.slice(0, split));
      body = body.slice(split).trimStart();
    }
    if (body) {
      chunks.push(body);
    }
    return chunks;
  });
}

export class WhatsAppClient {
  readonly format = whatsappText;
  constructor(
    private readonly config: WhatsAppConfig,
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
    const result = await fetcher(
      `${graph}/${this.config.phoneId}/${media ? 'media' : 'messages'}`,
      {
        method: 'POST',
        // Workers reject redirect: 'error' by default. Reject 3xx via the response status.
        redirect: 'manual',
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
      await result.body?.cancel();
      return '';
    }
    if (!result.body) {
      throw new WhatsAppError(502);
    }
    const bytes = await readBoundedBytes(
      result.body.getReader(),
      16384,
      () => new WhatsAppError(502),
    );
    return z
      .object({ id: z.string().regex(/^\d+$/) })
      .parse(JSON.parse(new TextDecoder().decode(bytes))).id;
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const refresh = () => {
      if (controller.signal.aborted) {
        return;
      }
      clearTimeout(timer);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]);
      void this.post(
        { status: 'read', message_id: messageId, typing_indicator: { type: 'text' } },
        signal,
      ).catch((error: unknown) => {
        if (error instanceof WhatsAppError) {
          console.warn('WhatsApp typing rejected', { status: error.status, code: error.code });
        } else if (!controller.signal.aborted) {
          console.warn('WhatsApp typing unavailable', { timeout: signal.aborted });
        }
      });
      // Meta clears the indicator on reply or after 25 seconds.
      timer = setTimeout(refresh, 20000);
    };
    return {
      start: () => {
        if (timer === undefined) {
          refresh();
        }
      },
      refresh,
      stop() {
        clearTimeout(timer);
        controller.abort();
      },
    };
  }
  private async photo(chart: ChartDelivery, language: string, caption: string) {
    const png = statisticsPng(chart.data, language);
    if (!png) {
      return false;
    }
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
  async reply(text: string, links: string[], language: string, chart?: ChartDelivery) {
    const chunks = parts(text, links, language, Boolean(chart));
    if (chart && (!chunks.length || (chunks[0]?.length ?? 0) > 1024)) {
      chunks.unshift('');
    }
    if (chart?.reflection) {
      chunks.push(...parts(chart.reflection, [], language));
    }
    for (const [index, chunk] of chunks.entries()) {
      if (chart && index < chart.sentParts) {
        continue;
      }
      const image = chart && index === 0 && (await this.photo(chart, language, chunk));
      if (!image && chunk) {
        await this.text(chunk);
      }
      if (chart && index + 1 < chunks.length) {
        await chart.checkpoint(index + 1);
      }
    }
  }
}
