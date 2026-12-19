import type { DiscordConfig, WhatsAppConfig } from '../../core/messenger.js';
import { graph } from './whatsapp-client.js';
import { z } from 'zod';
import { isSupportedLanguage, supportedLanguageOrName } from '../../../shared/i18n/languages.js';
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
const SHORT_CLIP_SECONDS = 10;
const transcript = z.object({
  text: z.string().trim().min(1).max(4000),
  language: z.string().max(40).optional(),
  duration: z.number().nonnegative().optional(),
});

export type SelectTranscript = (
  automatic: string,
  hinted: string,
) => Promise<'automatic' | 'hinted' | 'unclear'>;

interface TranscriptionReview {
  voiceLanguage?: string | null | undefined;
  language: string;
  select: SelectTranscript;
  renew: () => Promise<void>;
  onResponse: (payload: unknown) => Promise<void>;
}

class InvalidAudio extends Error {}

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

function comparable(text: string) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[.。!！]+$/u, '');
}

async function resolveTranscript(
  audio: TelegramAudio,
  recognize: (language?: string) => Promise<z.infer<typeof transcript>>,
  review?: TranscriptionReview,
) {
  // The explicit spoken language is independent of the UI and reply languages.
  if (isSupportedLanguage(review?.voiceLanguage)) {
    return (await recognize(review.voiceLanguage)).text;
  }
  const first = await recognize();
  const detected = first.language?.trim();
  const duration = first.duration ?? audio.duration;
  if (
    !review ||
    !isSupportedLanguage(review.language) ||
    duration > SHORT_CLIP_SECONDS ||
    !detected ||
    supportedLanguageOrName(detected) === review.language
  ) {
    return first.text;
  }

  // Auto-detection has turned a two-second Russian logging request into
  // fluent Portuguese. Forcing the UI language also breaks bilingual use.
  // Only retry a short mismatch, and never act on conflicting quantities.
  await review.renew();
  const second = await recognize(review.language);
  if (comparable(first.text) === comparable(second.text)) {
    return first.text;
  }
  const choice = await review.select(first.text, second.text);
  if (choice === 'unclear') {
    return null;
  }
  return choice === 'automatic' ? first.text : second.text;
}

export async function transcribeTelegramAudio(
  key: string,
  token: string,
  audio: TelegramAudio,
  fetcher: typeof fetch,
  review?: TranscriptionReview,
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
    return await transcribeFile(key, file, details.result.file_path, audio, fetcher, review);
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    // Never propagate fetch errors containing the bot token. Let the delivery
    // lease retry network failures, including timeouts and interrupted reads.
    // eslint-disable-next-line preserve-caught-error -- the original cause may contain a Telegram credential.
    throw Error('Audio processing failed.');
  }
}

async function transcribeFile(
  key: string,
  file: Response,
  path: string,
  audio: TelegramAudio,
  fetcher: typeof fetch,
  review?: TranscriptionReview,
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
    const result = await json(response);
    await review?.onResponse(result);
    const parsed = transcript.parse(result);
    // Providers may report whole seconds while the transcription includes a fractional tail.
    if (Math.floor(parsed.duration ?? 0) > MAX_AUDIO_SECONDS) {
      throw new InvalidAudio();
    }
    return parsed;
  }
  const selected = await resolveTranscript(audio, recognize, review);
  return selected;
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
    return await transcribeFile(
      config.key,
      file,
      `voice.${ext}`,
      { file_id: mediaId, duration: MAX_AUDIO_SECONDS },
      fetcher,
      review,
    );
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
    return await transcribeFile(
      config.key,
      file,
      `voice.${match[1]}`,
      { file_id: 'discord', duration: MAX_AUDIO_SECONDS },
      fetcher,
      review,
    );
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    throw error;
  }
}
