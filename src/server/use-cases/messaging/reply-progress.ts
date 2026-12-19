import type { ModelItem } from '../bot/ai-types.js';

export interface ReplyProgress {
  sentParts: number;
  checkpoint: (count: number) => Promise<void>;
}

// Retry only the idempotent database write. The provider has already accepted the part.
export async function checkpointDelivery(save: () => Promise<unknown>) {
  try {
    await save();
  } catch {
    await save();
  }
}

export function replyProgress(state: ModelItem[], save: () => Promise<void>): ReplyProgress {
  // The initial user message exists even when this answer used no tools.
  const first = state[0];
  const legacy = state.findLast((item) => item.type === 'function_call_output');
  const sent = first?.replyParts ?? legacy?.telegramSentParts;
  return {
    sentParts: typeof sent === 'number' && Number.isSafeInteger(sent) && sent > 0 ? sent : 0,
    async checkpoint(count) {
      if (!first) {
        throw Error('Cannot checkpoint a reply without turn state.');
      }
      first.replyParts = count;
      await checkpointDelivery(save);
    },
  };
}

export async function sendParts<T>(
  parts: T[],
  progress: ReplyProgress | undefined,
  send: (part: T, index: number) => Promise<void>,
) {
  for (const [index, part] of parts.entries()) {
    if (progress && index < progress.sentParts) {
      continue;
    }
    await send(part, index);
    if (progress && index + 1 < parts.length) {
      await progress.checkpoint(index + 1);
    }
  }
}
