import { z } from 'zod';
import { dayReviewPath, RUBRIC_PATH, SETTINGS_PATH } from '../../../shared/app-routes.js';
import { DEFAULT_PUBLIC_URL } from '../../../shared/config.js';
import type { ModelItem } from './ai-types.js';
import { isReadOnlyTool } from './state-budget.js';

const event = z.object({ date: z.iso.date() });
const receipt = z.object({
  error: z.unknown().optional(),
  version: z.number().optional(),
  usesDefaultTarget: z.boolean().optional(),
  event: event.optional(),
  deleted: event.optional(),
  previousDate: z.iso.date().optional(),
});
const output = receipt.extend({
  results: z.array(z.object({ name: z.string(), result: receipt })).optional(),
  telegramConfirmation: z.string().optional(),
});

function readOutput(item: ModelItem) {
  try {
    return output.parse(JSON.parse(item.output ?? ''));
  } catch {
    return null;
  }
}

export function writes(state: ModelItem[]) {
  const calls = new Map(
    state.filter((item) => item.type === 'function_call').map((item) => [item.call_id, item.name]),
  );
  return state.flatMap((item) => {
    const name = calls.get(item.call_id);
    if (item.type !== 'function_call_output' || !name || isReadOnlyTool(name)) {
      return [];
    }
    const result = readOutput(item);
    if (!result || result.error) {
      return [];
    }
    const actions = name === 'batch_events' ? (result.results ?? []) : [{ name, result }];
    const saved = actions.filter((action) => !action.result.error);
    return saved.length ? [{ item, saved, confirmation: result.telegramConfirmation }] : [];
  });
}

export function changeLinks(
  state: ModelItem[],
  publicUrl = DEFAULT_PUBLIC_URL,
  pendingTelegram = false,
): string[] {
  const saved = writes(state)
    .filter((write) => !pendingTelegram || !write.confirmation)
    .flatMap((write) => write.saved);
  return receiptLinks(saved, publicUrl, !pendingTelegram);
}

export function receiptLinks(
  saved: ReturnType<typeof writes>[number]['saved'],
  publicUrl = DEFAULT_PUBLIC_URL,
  includePrevious = false,
) {
  const urls = new Set<string>();
  for (const { name, result } of saved) {
    if (name === 'update_rubric' && Number.isInteger(result.version)) {
      urls.add(new URL(RUBRIC_PATH, publicUrl).href);
    } else if (name === 'set_point_target' && result.usesDefaultTarget === false) {
      urls.add(new URL(SETTINGS_PATH, publicUrl).href);
    } else if (['add_event', 'edit_event', 'delete_event'].includes(name)) {
      const date = result.event?.date ?? result.deleted?.date;
      if (date) {
        urls.add(new URL(dayReviewPath(date), publicUrl).href);
      }
      if (includePrevious && result.previousDate) {
        urls.add(new URL(dayReviewPath(result.previousDate), publicUrl).href);
      }
    }
  }
  return [...urls];
}
