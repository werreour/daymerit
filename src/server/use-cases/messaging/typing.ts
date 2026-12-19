// Typing is best effort. A slow or rejected refresh cannot delay the reply.
export function typingIndicator(interval: number, send: (signal: AbortSignal) => Promise<unknown>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function refresh() {
    if (controller.signal.aborted) {
      return;
    }
    clearTimeout(timer);
    void send(controller.signal).catch(() => undefined);
    timer = setTimeout(refresh, interval);
  }
  return {
    signal: controller.signal,
    refresh,
    start: () => {
      if (timer === undefined) {
        refresh();
      }
    },
    stop: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}
