import { discardBody, readBytes, readJson } from './http.js';

export const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 180;

export class InvalidAudio extends Error {}

async function checkStatus(response: Response) {
  if (response.ok) {
    return;
  }
  await discardBody(response);
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    throw Error('Audio processing failed.');
  }
  throw new InvalidAudio();
}

export async function audioJson(response: Response) {
  await checkStatus(response);
  return readJson(response, 256_000, () => new InvalidAudio());
}

function audioFormat(path: string) {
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

// Use a generic filename and content type for the next provider.
export async function audioFile(response: Response, path: string) {
  await checkStatus(response);
  const bytes = await readBytes(response, MAX_AUDIO_BYTES, () => new InvalidAudio());
  if (!bytes.length) {
    return null;
  }
  const { name, type } = audioFormat(path);
  return new File([new Uint8Array(bytes)], name, { type });
}
