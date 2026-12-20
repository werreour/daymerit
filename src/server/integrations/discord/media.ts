import { audioFile } from '../audio.js';
import { providerRequest } from '../http.js';

export async function downloadAudio(id: string, fetcher: typeof fetch, renew: () => Promise<void>) {
  // Discord attachment URLs are signed by the CDN. Never send bot credentials there.
  const url = new URL(id);
  const match = url.pathname.match(/^\/attachments\/\d+\/\d+\/[^/]+\.(ogg|mp3|m4a|mp4|wav|webm)$/i);
  if (url.origin !== 'https://cdn.discordapp.com' || url.username || url.password || !match?.[1]) {
    return null;
  }
  await renew();
  const file = await providerRequest(fetcher, url, { signal: AbortSignal.timeout(20_000) });
  return audioFile(file, `voice.${match[1]}`);
}
