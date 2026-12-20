import { z } from 'zod';
import { audioJson, InvalidAudio, MAX_AUDIO_SECONDS } from '../audio.js';
import { discardBody, providerRequest } from '../http.js';
import type { XaiClientOptions } from './client.js';

export class TranscriptionUnavailable extends Error {}

const transcript = z.object({
  // Discard unusable text without relaxing duration or response size limits.
  text: z.string().trim().max(4000).catch(''),
  duration: z.number().nonnegative().optional(),
});

export async function transcribe(
  { key, fetcher = fetch, onResponse }: XaiClientOptions,
  file: File,
  language?: string,
) {
  const form = new FormData();
  form.set('model', 'grok-voice-transcribe-2.0');
  if (language) {
    form.set('language', language);
  }
  // The audio file must be the last multipart field.
  form.set('file', file);
  const response = await providerRequest(fetcher, 'https://api.x.ai/v1/stt', {
    signal: AbortSignal.timeout(30000),
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if ([401, 402, 403, 404].includes(response.status)) {
    await discardBody(response);
    throw new TranscriptionUnavailable(
      `Speech service refused transcription (HTTP ${response.status}).`,
    );
  }
  // A provider can reject just one language hint for an otherwise valid clip.
  if (response.status === 400 || response.status === 422) {
    await discardBody(response);
    return '';
  }
  const result = await audioJson(response);
  await onResponse?.(result);
  const parsed = transcript.parse(result);
  // Providers may report whole seconds while the transcription includes a fractional tail.
  if (Math.floor(parsed.duration ?? 0) > MAX_AUDIO_SECONDS) {
    throw new InvalidAudio();
  }
  return parsed.text;
}
