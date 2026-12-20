import { z } from 'zod';
import {
  audioFile,
  audioJson,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_SECONDS,
  InvalidAudio,
} from '../audio.js';
import { providerRequest } from '../http.js';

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
export interface TelegramAudio {
  file_id: string;
  duration: number;
  file_size?: number | undefined;
}

export async function downloadAudio(token: string, audio: TelegramAudio, fetcher: typeof fetch) {
  if (audio.duration > MAX_AUDIO_SECONDS || (audio.file_size ?? 0) > MAX_AUDIO_BYTES) {
    return null;
  }
  try {
    const signal = AbortSignal.timeout(30_000);
    const metadata = await providerRequest(
      fetcher,
      `https://api.telegram.org/bot${token}/getFile`,
      {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: audio.file_id }),
      },
    );
    const details = fileResponse.parse(await audioJson(metadata));
    const path = details.result.file_path.split('/').map(encodeURIComponent).join('/');
    const file = await providerRequest(
      fetcher,
      `https://api.telegram.org/file/bot${token}/${path}`,
      { signal },
    );
    return await audioFile(file, details.result.file_path);
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    // Both Telegram URLs include credentials, including on interrupted reads.
    // eslint-disable-next-line preserve-caught-error -- the original cause may contain a Telegram credential.
    throw Error('Audio processing failed.');
  }
}
