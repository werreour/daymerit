import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { updateProfile, type Profile } from '../api/account.js';
import { isAbortError } from '../ui/useAbortLifetime.js';
import { getLanguage, setLanguage, subscribeLanguage } from './register.js';

export interface UseLanguagePersistenceOptions {
  accountId: string | null;
  setProfile: (updater: (current: Profile) => Profile) => void;
  onError?: ((error: unknown) => void) | undefined;
  onSelectStart?: (() => void) | undefined;
}

export function useLanguagePersistence({
  accountId,
  setProfile,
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
        await updateProfile({ language: code, expectedAccount: accountId, signal });
        if (signal.aborted || token !== tokenRef.current) {
          return;
        }
        setProfile((current) =>
          current.id === accountId ? { ...current, language: code } : current,
        );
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
    [accountId, onError, onSelectStart, setProfile],
  );

  return { languageSaving, selectLanguage };
}
