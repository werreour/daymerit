import { z } from 'zod';
import { audioFile, audioJson, MAX_AUDIO_BYTES } from '../audio.js';
import { providerRequest } from '../http.js';
import type { WhatsAppConfig } from '../../core/messenger.js';
import { graph } from './graph.js';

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

export async function downloadAudio(
  config: Pick<WhatsAppConfig, 'token' | 'phoneId'>,
  mediaId: string,
  fetcher: typeof fetch,
  renew: () => Promise<void>,
) {
  const options = {
    signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${config.token}` },
  };
  const response = await providerRequest(
    fetcher,
    `${graph}/${mediaId}?phone_number_id=${config.phoneId}`,
    options,
  );
  const media = mediaResponse.parse(await audioJson(response));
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
  await renew();
  const file = await providerRequest(fetcher, url, options);
  return audioFile(file, `voice.${ext}`);
}
