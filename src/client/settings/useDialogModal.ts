import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

const CLOSE_ANIMATION_FALLBACK = 240;

export interface CloseAnimationHandle {
  promise: Promise<void>;
  cancel: () => void;
}

export function useAnimatedDialogClose(
  dialogRef: { current: HTMLDialogElement | null },
  onClosed: () => void,
) {
  const [closing, setClosing] = useState(false);
  const closeHandleRef = useRef<CloseAnimationHandle | null>(null);

  const cancelClose = useCallback(() => {
    closeHandleRef.current?.cancel();
    closeHandleRef.current = null;
  }, []);

  useEffect(() => cancelClose, [cancelClose]);

  const animateClose = useCallback((): Promise<void> => {
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open) {
      cancelClose();
      onClosed();
      return Promise.resolve();
    }
    if (closeHandleRef.current) {
      return closeHandleRef.current.promise;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.close();
      return Promise.resolve();
    }
    setClosing(true);
    let cancel = () => {};
    const promise = new Promise<void>((resolve) => {
      let settled = false;
      const finish = (shouldClose: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(fallback);
        dialog.removeEventListener('animationend', ended);
        dialog.classList.remove('closing');
        if (closeHandleRef.current?.promise === promise) {
          closeHandleRef.current = null;
        }
        setClosing(false);
        if (shouldClose) {
          if (dialog.open) {
            dialog.close();
          }
          onClosed();
        }
        resolve();
      };
      const ended = (event: AnimationEvent) => {
        if (event.target === dialog && event.animationName === 'dialog-disappear') {
          finish(true);
        }
      };
      cancel = () => {
        finish(false);
      };
      dialog.classList.add('closing');
      dialog.addEventListener('animationend', ended);
      const fallback = setTimeout(() => finish(true), CLOSE_ANIMATION_FALLBACK);
    });
    closeHandleRef.current = { promise, cancel };
    return promise;
  }, [cancelClose, dialogRef, onClosed]);

  return { animateClose, cancelClose, closeHandleRef, closing };
}

export function useDialogModalSync(
  dialogRef: { current: HTMLDialogElement | null },
  closeHandleRef: { current: CloseAnimationHandle | null },
  cancelClose: () => void,
  open: boolean,
  accountKey: string,
) {
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (closeHandleRef.current) {
        cancelClose();
      }
      if (!dialog.open) {
        dialog.showModal();
        dialog.scrollTop = 0;
      }
    } else if (dialog.open && !closeHandleRef.current) {
      dialog.close();
    }
  }, [dialogRef, closeHandleRef, cancelClose, open]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      dialog.scrollTop = 0;
    }
  }, [dialogRef, accountKey]);
}
