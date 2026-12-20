import type { DiscordConfig, WhatsAppConfig } from '../../core/messenger.js';
import { graph } from './whatsapp-client.js';
import { z } from 'zod';
import { normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { readBoundedBytes } from '../../../shared/bytes.js';

const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 180;
const fileResponse = z.object({
  ok: z.literal(true),
  result: z.object({
    file_path: z
      .string()
      .max(512)
      .regex(/^[\w-]+(?:\/[\w-]+)*\/[\p{L}\p{N}_ -][\p{L}\p{N}_ ().-]*\.\w{1,10}$/u),
    file_size: z.int().nonnegative().max(MAX_AUDIO_BYTES).optional(),
  }),
});
const transcript = z.object({
  // Discard unusable text without relaxing duration or response size limits.
  text: z.string().trim().max(4000).catch(''),
  duration: z.number().nonnegative().optional(),
});

export type SelectTranscript = (
  automatic: string,
  preferred: string,
) => Promise<'automatic' | 'preferred' | 'unclear'>;

interface TranscriptionReview {
  voiceLanguage?: string | null | undefined;
  language: string;
  select: SelectTranscript;
  renew: () => Promise<void>;
  onResponse: (payload: unknown) => Promise<void>;
}

class InvalidAudio extends Error {}
export class TranscriptionUnavailable extends Error {}

async function bounded(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get('Content-Length')) > limit) {
    await response.body?.cancel();
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw Error('Audio service unavailable.');
    }
    throw new InvalidAudio();
  }
  return readBoundedBytes(response.body.getReader(), limit, () => new InvalidAudio());
}

async function json(response: Response): Promise<unknown> {
  const bytes = await bounded(response, 256000);
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function audioFile(path: string) {
  const format = path.split('.').at(-1)?.toLowerCase();
  switch (format) {
    case 'oga':
    case 'ogg':
    case 'opus':
      return { type: 'audio/ogg', name: 'voice.ogg' };
    case 'mp3':
      return { type: 'audio/mpeg', name: 'audio.mp3' };
    case 'm4a':
    case 'mp4':
      return { type: 'audio/mp4', name: 'audio.m4a' };
    default:
      return { type: 'application/octet-stream', name: `audio.${format ?? 'bin'}` };
  }
}

export interface TelegramAudio {
  file_id: string;
  duration: number;
  file_size?: number | undefined;
}

export async function transcribeTelegramAudio(
  key: string,
  token: string,
  audio: TelegramAudio,
  fetcher: typeof fetch,
  review: TranscriptionReview,
) {
  if (audio.duration > MAX_AUDIO_SECONDS || (audio.file_size ?? 0) > MAX_AUDIO_BYTES) {
    return null;
  }
  // Both Telegram URLs include credentials. Never forward a redirect or propagate
  // a fetch error containing the URL into logs or into model context.
  try {
    const options = { signal: AbortSignal.timeout(30000), redirect: 'manual' as const };
    const metadata = await fetcher(`https://api.telegram.org/bot${token}/getFile`, {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: audio.file_id }),
    });
    const details = fileResponse.parse(await json(metadata));
    const path = details.result.file_path.split('/').map(encodeURIComponent).join('/');
    const file = await fetcher(`https://api.telegram.org/file/bot${token}/${path}`, options);
    return await transcribeFile(key, file, details.result.file_path, fetcher, review);
  } catch (error) {
    if (error instanceof TranscriptionUnavailable) {
      throw error;
    }
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    // Never propagate fetch errors containing the bot token. Let the delivery
    // lease retry network failures, including timeouts and interrupted reads.
    // eslint-disable-next-line preserve-caught-error -- the original cause may contain a Telegram credential.
    throw Error('Audio processing failed.');
  }
}

// A service refusal affects the whole recording. Otherwise retry a temporary
// failure before asking the speaker for a new recording, in either pass order.
function rejectRecognition(...results: PromiseSettledResult<string>[]): never {
  const failures = results.filter((result) => result.status === 'rejected');
  const refusal = failures.find(({ reason }) => reason instanceof TranscriptionUnavailable);
  if (refusal) {
    throw refusal.reason;
  }
  const retry = failures.find(
    ({ reason }) => !(reason instanceof InvalidAudio || reason instanceof z.ZodError),
  );
  if (retry) {
    throw retry.reason;
  }
  throw new InvalidAudio();
}

async function transcribeFile(
  key: string,
  file: Response,
  path: string,
  fetcher: typeof fetch,
  review: TranscriptionReview,
) {
  const bytes = await bounded(file, MAX_AUDIO_BYTES);
  if (!bytes.length) {
    return null;
  }
  const fileInfo = audioFile(path);
  const blob = new Blob([new Uint8Array(bytes)], { type: fileInfo.type });
  async function recognize(language?: string) {
    const form = new FormData();
    form.set('model', 'grok-voice-transcribe-2.0');
    if (language) {
      form.set('language', language);
    }
    // The audio file must be the last multipart field.
    form.set('file', blob, fileInfo.name);
    const response = await fetcher('https://api.x.ai/v1/stt', {
      // Workers reject redirect: 'error' by default. Reject 3xx via the response status.
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if ([401, 402, 403, 404].includes(response.status)) {
      await response.body?.cancel();
      throw new TranscriptionUnavailable(
        `Speech service refused transcription (HTTP ${response.status}).`,
      );
    }
    // A provider can reject just one language hint for an otherwise valid clip.
    if (response.status === 400 || response.status === 422) {
      await response.body?.cancel();
      return '';
    }
    const result = await json(response);
    await review.onResponse(result);
    const parsed = transcript.parse(result);
    // Providers may report whole seconds while the transcription includes a fractional tail.
    if (Math.floor(parsed.duration ?? 0) > MAX_AUDIO_SECONDS) {
      throw new InvalidAudio();
    }
    return parsed.text;
  }

  const language = normalizeLanguageOrName(review.voiceLanguage ?? review.language);
  await review.renew();
  // Settle both requests before releasing the delivery or retrying the recording.
  const [automatic, preferred] = await Promise.allSettled([recognize(), recognize(language)]);
  if (automatic.status === 'rejected' || preferred.status === 'rejected') {
    rejectRecognition(automatic, preferred);
  }
  if (!automatic.value && !preferred.value) {
    return null;
  }
  const choice = await review.select(automatic.value, preferred.value);
  if (choice === 'unclear') {
    return null;
  }
  return (choice === 'preferred' ? preferred.value : automatic.value) || null;
}

const mediaResponse = z.object({
  id: z.string(),
  url: z.url(),
  file_size: z.int().positive().max(MAX_AUDIO_BYTES),
  mime_type: z.string(),
});
const extensions = new Map([
  ['audio/ogg', 'ogg'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'mp4'],
  ['audio/aac', 'aac'],
  ['audio/amr', 'amr'],
]);

export async function transcribeWhatsAppAudio(
  config: WhatsAppConfig,
  mediaId: string,
  fetcher: typeof fetch,
  review: TranscriptionReview,
) {
  try {
    const options = {
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${config.token}` },
      redirect: 'manual' as const,
    };
    const response = await fetcher(
      `${graph}/${mediaId}?phone_number_id=${config.phoneId}`,
      options,
    );
    const media = mediaResponse.parse(await json(response));
    const url = new URL(media.url);
    const ext = extensions.get(media.mime_type.split(';')[0] ?? '');
    // Never forward the access token to an arbitrary host or redirect.
    if (
      !ext ||
      media.id !== mediaId ||
      url.origin !== 'https://lookaside.fbsbx.com' ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/whatsapp_business/')
    ) {
      return null;
    }
    await review.renew();
    const file = await fetcher(url, options);
    return await transcribeFile(config.key, file, `voice.${ext}`, fetcher, review);
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    throw error;
  }
}

export async function transcribeMessengerAudio(
  config: WhatsAppConfig | DiscordConfig,
  id: string,
  fetcher: typeof fetch,
  review: TranscriptionReview,
) {
  if (!('appId' in config)) {
    return transcribeWhatsAppAudio(config, id, fetcher, review);
  }
  // Discord attachment URLs are signed by the CDN. Never send bot credentials there.
  const url = new URL(id);
  const match = url.pathname.match(/^\/attachments\/\d+\/\d+\/[^/]+\.(ogg|mp3|m4a|mp4|wav|webm)$/i);
  if (url.origin !== 'https://cdn.discordapp.com' || url.username || url.password || !match?.[1]) {
    return null;
  }
  await review.renew();
  try {
    const file = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
    return await transcribeFile(config.key, file, `voice.${match[1]}`, fetcher, review);
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    throw error;
  }
}
