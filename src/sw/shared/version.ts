export async function currentBuild(): Promise<string> {
  const response = await fetch('/version.json', {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  });
  const data: unknown = response.ok && !response.redirected ? await response.json() : null;
  if (
    !data ||
    typeof data !== 'object' ||
    !('buildId' in data) ||
    typeof data.buildId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.buildId)
  ) {
    throw new Error('The app version is unavailable.');
  }
  return data.buildId;
}
