import type { AudioSource } from '../../src/server/integrations/messenger.js';
import { createTelegramApi } from '../../src/server/integrations/telegram/api.js';
import { createTelegramClient } from '../../src/server/integrations/telegram/client.js';
import type { TelegramAudio } from '../../src/server/integrations/telegram/media.js';
import { createXaiClient } from '../../src/server/integrations/xai/client.js';
import {
  transcribeAudio,
  type SelectTranscript,
} from '../../src/server/use-cases/bot/transcription.js';

interface Review {
  language: string;
  voiceLanguage?: string;
  renew: () => Promise<void>;
  onResponse: (payload: unknown) => Promise<void>;
  select: SelectTranscript;
}

export function recognize<T>(
  source: AudioSource<T>,
  attachment: T,
  fetcher: typeof fetch,
  review: Review,
) {
  const speech = createXaiClient({ key: 'mock', fetcher, onResponse: review.onResponse });
  return transcribeAudio(
    source,
    attachment,
    { ...speech, selectTranscript: review.select },
    { language: review.language, voice_language: review.voiceLanguage },
    review.renew,
  );
}

export function recognizeTelegram(
  token: string,
  audio: TelegramAudio,
  fetcher: typeof fetch,
  review: Review,
) {
  const api = createTelegramApi(token, { timeoutSeconds: 35, fetcher });
  return recognize(createTelegramClient(api, 123, token, fetcher), audio, fetcher, review);
}
