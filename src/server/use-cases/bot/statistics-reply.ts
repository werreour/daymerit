import { z } from 'zod';
import { localeForLanguage, normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { confirmedChanges } from './ai-types.js';
import { claimsMatchReceipts, type Receipts } from './write-receipts.js';
import type { ModelResponse } from './ai-types.js';
import { recapCount } from '../../i18n/bot.js';
import { parseJsonObject } from './state-budget.js';
import { periodLabel, type Statistics } from './statistics-card.js';
import { toStrictJsonSchema } from './tool-definitions.js';
import { outputText } from './xai.js';

// These strings are prose. Bound the response as a whole in the scoring
// loop, then let Telegram split it without rejecting long words or names.
const line = z
  .string()
  .trim()
  .transform((text) => text.replace(/\s+/gu, ' '));

// Keep generation constrained, but tolerate extra items and empty strings
// at delivery. An imperfect field must not erase unrelated observations.
function lines(limit: number) {
  return z
    .array(line)
    .transform((items) => items.filter(Boolean).slice(0, limit))
    .meta({ maxItems: limit });
}

function contract(period: Statistics['period']) {
  const section = z.strictObject({
    topic: line.nullable(),
    items: lines(period === 'month' ? 4 : 3),
  });
  const caption =
    period === 'day'
      ? z
          .strictObject({ entries: lines(16) })
          .optional()
          .catch(undefined)
      : z
          .strictObject({
            sections: z
              .array(section)
              .transform((sections) => sections.filter(({ items }) => items.length).slice(0, 3))
              .meta({ maxItems: 3 }),
          })
          .optional()
          .catch(undefined);
  const schema = z.strictObject({
    emptyNote: line.nullable().optional().catch(undefined),
    confirmation: line.nullable().optional(),
    confirmedChanges: confirmedChanges.optional().catch([]),
    answer: z.string().trim().nullable().optional(),
    caption,
    reflection: lines(3).optional().catch(undefined),
  });
  const format = {
    type: 'json_schema',
    name: 'calendar_recap',
    strict: true,
    schema: toStrictJsonSchema(schema),
  };
  return { schema, format };
}

const formats = {
  day: contract('day'),
  week: contract('week'),
  month: contract('month'),
};

export function recapContract(period: Statistics['period']) {
  return formats[period];
}

function highlight(text: string) {
  const item = text.replace(/^(?:[•*-]\s+)+/u, '');
  return /^\p{Extended_Pictographic}/u.test(item) ? item : `• ${item}`;
}

function opening(data: Statistics, language: string) {
  const code = normalizeLanguageOrName(language);
  const title = periodLabel(data, localeForLanguage(code));
  const total = recapCount(code, data.totalPoints, 'points');
  const count = data.period === 'day' ? recapCount(code, data.eventCount, 'entries') : null;
  return [title, `**${total}**`, count].filter(Boolean).join(' · ');
}

function dailyLines(entries: string[], data: Statistics, language: string) {
  const activities = data.activities ?? [];
  const exact = entries.length === activities.length;
  const lines = entries.map((entry, index) => {
    const points = exact ? activities[index]?.points : undefined;
    const score = points === undefined ? '' : ` — ${points > 0 ? '+' : ''}${points}`;
    return highlight(`${entry}${score}`);
  });
  if (data.eventCount > lines.length) {
    lines.push(`… +${recapCount(language, data.eventCount - lines.length, 'entries')}`);
  }
  return lines.join('\n');
}

// Persist the assembled messages before delivery, so retries use the same
// paragraphs, entity offsets and message boundaries as the first attempt.
export function unpackRecap(
  response: ModelResponse,
  data: Statistics,
  language: string,
  pendingChanges: Receipts = [],
): ModelResponse {
  const parsed = recapContract(data.period).schema.safeParse(parseJsonObject(outputText(response)));
  // A malformed caption must not lose verified totals or trigger another paid turn.
  const { answer, caption, reflection = [], confirmation, emptyNote } = parsed.data ?? {};
  if (answer) {
    return {
      output: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: answer }] },
      ],
    };
  }
  const facts = [opening(data, language)];
  const claims = parsed.data?.confirmedChanges;
  if (confirmation && claims?.length && claimsMatchReceipts(pendingChanges, claims)) {
    facts.push(confirmation);
  }
  if (!data.eventCount && emptyNote) {
    facts.push(emptyNote);
  }
  if (data.eventCount && caption && 'entries' in caption) {
    facts.push(dailyLines(caption.entries, data, language));
  } else if (data.eventCount && caption && 'sections' in caption) {
    for (const { topic, items } of caption.sections) {
      const title = topic ? `**${topic.replaceAll('**', '')}**` : null;
      facts.push([title, ...items.map(highlight)].filter(Boolean).join('\n'));
    }
  }
  return {
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: facts.filter(Boolean).join('\n\n') }],
        destinations: data.period === 'day' ? [data.from] : [],
        telegramReflection: data.eventCount ? reflection.join('\n\n') : '',
      },
    ],
  };
}
