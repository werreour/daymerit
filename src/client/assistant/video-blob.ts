const resolvedBlobs = new Map<string, string>();
const inflightLoads = new Map<string, Promise<string>>();
const retainerCounts = new Map<string, number>();

export function getCachedVideoBlob(source: string): string | undefined {
  return resolvedBlobs.get(source);
}

export function retainVideoBlob(source: string): void {
  retainerCounts.set(source, (retainerCounts.get(source) ?? 0) + 1);
}

export function evictVideoBlob(source: string): void {
  const existing = resolvedBlobs.get(source);
  if (!existing) {
    return;
  }
  resolvedBlobs.delete(source);
  URL.revokeObjectURL(existing);
}

export function releaseVideoBlob(source?: string): void {
  if (source === undefined) {
    retainerCounts.clear();
    for (const [key, objectUrl] of resolvedBlobs) {
      resolvedBlobs.delete(key);
      URL.revokeObjectURL(objectUrl);
    }
    return;
  }
  const current = retainerCounts.get(source) ?? 0;
  if (current > 1) {
    retainerCounts.set(source, current - 1);
    return;
  }
  retainerCounts.delete(source);
  evictVideoBlob(source);
}

export function loadVideoBlob(source: string): Promise<string> {
  const existing = resolvedBlobs.get(source);
  if (existing) {
    return Promise.resolve(existing);
  }
  const inflight = inflightLoads.get(source);
  if (inflight) {
    return inflight;
  }
  const pending = fetch(source, { credentials: 'same-origin' })
    .then(async (response) => {
      if (!response.ok) {
        throw Error(`Video fetch failed (${response.status})`);
      }
      const blob = await response.blob();
      if (blob.type && !blob.type.startsWith('video/')) {
        throw Error(`Unexpected video content type: ${blob.type}`);
      }
      const objectUrl = URL.createObjectURL(blob);
      if ((retainerCounts.get(source) ?? 0) <= 0) {
        URL.revokeObjectURL(objectUrl);
        return objectUrl;
      }
      const stale = resolvedBlobs.get(source);
      if (stale) {
        URL.revokeObjectURL(stale);
      }
      resolvedBlobs.set(source, objectUrl);
      return objectUrl;
    })
    .finally(() => {
      inflightLoads.delete(source);
    });
  inflightLoads.set(source, pending);
  return pending;
}
