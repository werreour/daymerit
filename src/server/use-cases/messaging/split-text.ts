import { sliceSafe } from '../../../shared/text.js';

// Keep boundaries stable for partially delivered replies. Prefer whitespace
// in the second half of a part and never cut a surrogate pair.
export function splitText(body: string, limit: 2000 | 4096) {
  const chunks: string[] = [];
  while (body.length > limit) {
    const head = sliceSafe(body, limit);
    const space = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
    const end = space > limit / 2 ? space : head.length;
    chunks.push(body.slice(0, end));
    body = body.slice(end).trimStart();
  }
  if (body) {
    chunks.push(body);
  }
  return chunks;
}
