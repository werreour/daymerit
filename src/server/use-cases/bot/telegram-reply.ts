import type { MessageEntity } from 'grammy/types';
import { Lexer, type Token } from 'marked';
import { RUBRIC_PATH, SETTINGS_PATH } from '../../../shared/app-routes.js';
import { parseCivilDate } from '../../../shared/civil-date.js';
import { localeForLanguage, normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { sliceSafe } from '../../../shared/text.js';
import { botText } from './language.js';

const CHUNK_SIZE = 3800;

function destination(url: string, language: string) {
  const { pathname } = new URL(url);
  const code = normalizeLanguageOrName(language);
  if (pathname === RUBRIC_PATH || pathname === SETTINGS_PATH) {
    return {
      key: pathname.slice(1),
      label: botText(code, pathname === RUBRIC_PATH ? 'guideLabel' : 'settingsLabel'),
    };
  }
  const key = pathname.split('/')[2] ?? '';
  const date = parseCivilDate(key);
  const label =
    date?.toLocaleDateString(localeForLanguage(code), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
    }) ?? key;
  return { key, label };
}

// Only links from server-side write receipts can become Telegram entities.
// Remove legacy footer lines only when their exact destination is attached.
function cleanTelegramReply(reply: string, links: string[]): string {
  return reply
    .split('\n')
    .filter((line) => !links.includes(line.trim()))
    .join('\n')
    .replace(/^[*-][ \t]+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function renderReply(reply: string, links: string[], language: string) {
  const targets = new Map(links.map((url) => [url, destination(url, language)]));
  const entities: MessageEntity[] = [];
  let text = '';

  function link(href: string, offset: number, length: number) {
    const found = [...targets].find(
      ([url, { key }]) => href === key || href === url || href === new URL(url).pathname,
    );
    if (found && length > 0) {
      entities.push({ type: 'text_link', url: found[0], offset, length });
      targets.delete(found[0]);
    }
  }

  // Render tokens into plain text first. JavaScript offsets and Telegram
  // entities both use UTF-16, including when emoji precede a nested link.
  function append(token: Token, nested = false) {
    const offset = text.length;
    if (token.type === 'br') {
      text += '\n';
      return;
    }
    if (token.type === 'codespan' || token.type === 'escape') {
      text += typeof token.text === 'string' ? token.text : token.raw;
      if (token.type === 'codespan' && !nested && text.length > offset) {
        entities.push({ type: 'code', offset, length: text.length - offset });
      }
      return;
    }
    if (!('tokens' in token) || !token.tokens) {
      text += token.raw;
      return;
    }
    for (const child of token.tokens) {
      append(child, true);
    }
    const length = text.length - offset;
    if (token.type === 'link' && typeof token.href === 'string') {
      link(token.href, offset, length);
    } else if (length && (token.type === 'strong' || token.type === 'em' || token.type === 'del')) {
      const type =
        token.type === 'strong' ? 'bold' : token.type === 'em' ? 'italic' : 'strikethrough';
      entities.push({ type, offset, length });
    }
  }

  const source = cleanTelegramReply(reply, links);
  for (const token of Lexer.lexInline(source)) {
    append(token);
  }
  // A model that omits an anchor (or a partial failure) still leaves a way back.
  let first = true;
  for (const [url, { label }] of targets) {
    text += first ? (text ? '\n\n' : '') : ' · ';
    entities.push({ type: 'text_link', url, offset: text.length, length: label.length });
    text += label;
    first = false;
  }
  entities.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return { text, entities };
}

export function plainTelegramReply(reply: string): string {
  return renderReply(reply, [], 'en').text;
}

export function telegramReply(reply: string, links: string[], language: string, photo = false) {
  const { text, entities } = renderReply(reply, links, language);
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    const caption = photo && start === 0;
    const available = sliceSafe(text.slice(start), caption ? 1024 : CHUNK_SIZE);
    let end = start + available.length;
    if (caption && end < text.length) {
      const boundary = ['\n\n', '\n', ' ']
        .map((separator) => available.lastIndexOf(separator))
        .find((index) => index > 0);
      end = boundary ?? end;
    }
    // Keep short links together. Emphasis can span multiple messages.
    const crossing = entities.find(
      (e) =>
        e.type === 'text_link' && e.offset > start && e.offset < end && e.offset + e.length > end,
    );
    if (crossing) {
      end = crossing.offset;
    }
    const chunk = text.slice(start, end);
    if (chunk.trim()) {
      chunks.push({
        text: chunk,
        entities: entities
          .filter((e) => e.offset < end && e.offset + e.length > start)
          .map((e) => {
            const left = Math.max(start, e.offset);
            const right = Math.min(end, e.offset + e.length);
            return { ...e, offset: left - start, length: right - left };
          }),
      });
    }
    start = end;
    if (caption) {
      start += text.slice(end).match(/^\s+/)?.[0].length ?? 0;
    }
  }
  return chunks;
}

// Telegram cannot undo an accepted message. Retry only its idempotent
// database checkpoint once before falling back to normal queue recovery.
export async function checkpointTelegramDelivery(save: () => Promise<unknown>) {
  try {
    await save();
  } catch {
    await save();
  }
}
