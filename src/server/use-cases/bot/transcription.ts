import { z } from 'zod';
import { normalizeLanguageOrName } from '../../../shared/i18n/languages.js';
import { InvalidAudio } from '../../integrations/audio.js';
import { TranscriptionUnavailable } from '../../integrations/xai/transcription.js';
import type { AudioSource } from '../../integrations/messenger.js';

export type SelectTranscript = (
  automatic: string,
  preferred: string,
) => Promise<'automatic' | 'preferred' | 'unclear'>;

export interface Speech {
  transcribe: (file: File, language?: string) => Promise<string>;
  selectTranscript: SelectTranscript;
}

export async function transcribeAudio<T>(
  source: AudioSource<T>,
  attachment: T,
  speech: Speech,
  profile: { language: string; voice_language?: string | null | undefined },
  renew: () => Promise<void>,
) {
  try {
    const file = await source.downloadAudio(attachment);
    if (!file) {
      return null;
    }
    const language = normalizeLanguageOrName(profile.voice_language ?? profile.language);
    await renew();
    // Settle both requests before releasing the delivery or retrying the recording.
    const [automatic, preferred] = await Promise.allSettled([
      speech.transcribe(file),
      speech.transcribe(file, language),
    ]);
    if (automatic.status === 'rejected' || preferred.status === 'rejected') {
      rejectRecognition(automatic, preferred);
    }
    if (!automatic.value && !preferred.value) {
      return null;
    }
    const choice = await speech.selectTranscript(automatic.value, preferred.value);
    if (choice === 'unclear') {
      return null;
    }
    return (choice === 'preferred' ? preferred.value : automatic.value) || null;
  } catch (error) {
    if (error instanceof InvalidAudio || error instanceof z.ZodError) {
      return null;
    }
    throw error;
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
