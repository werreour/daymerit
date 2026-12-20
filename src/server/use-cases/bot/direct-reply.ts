import type { DirectClient } from '../../integrations/messenger.js';
import { splitText } from '../../integrations/split-text.js';
import { sendParts, type ReplyProgress } from '../messaging/reply-progress.js';
import { replyParts } from './reply.js';
import type { ChartDelivery } from './scoring-agent.js';
import { statisticsPng } from './statistics-renderer.js';

export async function sendDirectReply(
  client: DirectClient,
  body: string,
  links: string[],
  language: string,
  chart?: ChartDelivery,
  progress?: ReplyProgress,
) {
  function parts(text: string, destinations: string[], caption = false) {
    return replyParts(text, destinations, language, caption).flatMap((chunk) =>
      splitText(client.format(chunk.text, chunk.entities), client.textLimit),
    );
  }
  const chunks = parts(body, links, Boolean(chart) && client.captionLimit < client.textLimit);
  if (chart && (!chunks.length || (chunks[0]?.length ?? 0) > client.captionLimit)) {
    chunks.unshift('');
  }
  if (chart?.reflection) {
    chunks.push(...parts(chart.reflection, []));
  }
  await sendParts(chunks, progress, async (chunk, index) => {
    const png = chart && index === 0 ? statisticsPng(chart.data, language) : null;
    const sent = png && (await client.photo(png, chunk));
    if (!sent && chunk) {
      await client.text(chunk);
    }
  });
}
