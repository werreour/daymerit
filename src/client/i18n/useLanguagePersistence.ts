import { clearLangQuery } from '../../browser/i18n/preferences.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { sessionStore } from '../stores/index.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import { getLanguage, setLanguage, subscribeLanguage } from './register.js';

export interface UseLanguagePersistenceOptions {
  accountId: string | null;
  onError?: ((error: unknown) => void) | undefined;
  onSelectStart?: (() => void) | undefined;
}

export function useLanguagePersistence({
  accountId,
  onError,
  onSelectStart,
}: UseLanguagePersistenceOptions) {
  const [languageSaving, setLanguageSaving] = useState(false);
  const savingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef(0);
  const versionRef = useRef(0);

  useLayoutEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    savingRef.current = false;
    tokenRef.current += 1;
    setLanguageSaving(false);
    return () => {
      controller.abort();
      abortRef.current = null;
      savingRef.current = false;
    };
  }, [accountId]);

  useLayoutEffect(
    () =>
      subscribeLanguage(() => {
        versionRef.current += 1;
      }),
    [],
  );

  const selectLanguage = useCallback(
    async (code: string) => {
      if (savingRef.current) {
        return;
      }
      const signal = abortRef.current?.signal ?? AbortSignal.abort();
      if (signal.aborted) {
        return;
      }
      clearLangQuery();
      onSelectStart?.();
      const token = ++tokenRef.current;
      const previous = getLanguage();
      if (accountId === null) {
        setLanguage(code);
        return;
      }
      savingRef.current = true;
      setLanguageSaving(true);
      setLanguage(code);
      const expectedVersion = versionRef.current;
      try {
        await sessionStore.saveProfile({ language: code, expectedAccount: accountId, signal });
      } catch (error) {
        if (
          !signal.aborted &&
          !isAbortError(error) &&
          token === tokenRef.current &&
          versionRef.current === expectedVersion &&
          getLanguage() === code
        ) {
          setLanguage(previous);
          onError?.(error);
        }
      } finally {
        if (!signal.aborted && token === tokenRef.current) {
          savingRef.current = false;
          setLanguageSaving(false);
        }
      }
    },
    [accountId, onError, onSelectStart],
  );

  return { languageSaving, selectLanguage };
}
