import { SHELL_STATUS } from '../shared/cache-policy.js';

// A message avoids fetching sw.js on each navigation just to identify the worker.
export function shellBuild(worker: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (build: string | null) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(build);
    };
    const timeout = setTimeout(() => finish(null), 800);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (
        data &&
        typeof data === 'object' &&
        'type' in data &&
        data.type === SHELL_STATUS &&
        'buildId' in data &&
        typeof data.buildId === 'string'
      ) {
        finish(data.buildId);
        return;
      }
      finish(null);
    };
    try {
      worker.postMessage(SHELL_STATUS, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}
