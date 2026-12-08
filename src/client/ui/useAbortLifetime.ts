import { useCallback, useLayoutEffect, useMemo, useRef } from 'preact/hooks';

export interface AbortLifetime {
  getSignal: () => AbortSignal;
  isActive: () => boolean;
}

export function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError';
}

export function useAbortLifetime(active = true): AbortLifetime {
  const controllerRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    if (!active) {
      return undefined;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    return () => {
      controller.abort();
      controllerRef.current = null;
    };
  }, [active]);

  const getSignal = useCallback((): AbortSignal => {
    return controllerRef.current?.signal ?? AbortSignal.abort();
  }, []);

  const isActive = useCallback((): boolean => {
    const controller = controllerRef.current;
    return controller !== null && !controller.signal.aborted;
  }, []);

  return useMemo(() => ({ getSignal, isActive }), [getSignal, isActive]);
}
