import { cx } from '@linaria/core';
import type { ComponentChildren, RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { blurTouchControl, isTouchInputMode } from '../../browser/ui/interactions.js';
import {
  ownsSheetBackdrop,
  isTopModalSheet,
  modalStackVersion,
  registerModalSheet,
  unregisterModalSheet,
  updateModalSheetEscape,
} from './modal-stack.js';
import { ModalBackdrop, modalRoot, modalRootTop, ModalSurface } from './ModalSheet.styles.js';
import { useSheetSwipeDismiss } from './useSheetSwipeDismiss.js';

const REDUCED_MOTION_MEDIA = '(prefers-reduced-motion: reduce)';
const CLOSE_FALLBACK_MS = 320;

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCED_MOTION_MEDIA).matches;
}

function clearSheetInlineStyle(sheet: HTMLElement | null) {
  if (!sheet) {
    return;
  }
  sheet.style.transform = '';
  sheet.style.transition = '';
  sheet.style.willChange = '';
}

function focusSheetInitial(sheet: HTMLElement | null) {
  if (!sheet || isTouchInputMode()) {
    return;
  }
  const preferred = sheet.querySelector<HTMLElement>('[autofocus]');
  (preferred ?? sheet).focus({ preventScroll: true });
}

function restorePreviousFocus(previous: HTMLElement | null, sheet: HTMLElement | null) {
  const active = document.activeElement;
  if (active && active !== document.body && (!sheet || !sheet.contains(active))) {
    return;
  }
  if (isTouchInputMode()) {
    blurTouchControl(active);
    return;
  }
  if (previous && previous.isConnected) {
    previous.focus({ preventScroll: true });
  }
}

function waitForCloseTransition(sheet: HTMLDivElement | null, onDone: () => void): () => void {
  let done = false;
  const finish = () => {
    if (done) {
      return;
    }
    done = true;
    clearTimeout(timer);
    sheet?.removeEventListener('transitionend', onEnd);
    onDone();
  };
  const onEnd = (event: TransitionEvent) => {
    if (event.target === sheet && event.propertyName === 'transform') {
      finish();
    }
  };
  sheet?.addEventListener('transitionend', onEnd);
  const timer = setTimeout(finish, CLOSE_FALLBACK_MS);
  return () => {
    done = true;
    clearTimeout(timer);
    sheet?.removeEventListener('transitionend', onEnd);
  };
}

export interface ModalSheetProps {
  id: string;
  open: boolean;
  immediate?: boolean | undefined;
  layer?: 'default' | 'top' | undefined;
  dismissible?: boolean | undefined;
  swipeEnabled?: boolean | undefined;
  useCloseWatcher?: boolean | undefined;
  className?: string | undefined;
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  resetKey?: string | undefined;
  sheetRef?: RefObject<HTMLDivElement | null> | undefined;
  onDismiss?: (() => void) | undefined;
  onEscape?: (() => void) | undefined;
  onAfterClose?: (() => void) | undefined;
  children: ComponentChildren;
}

interface MountedModalSheetProps extends ModalSheetProps {
  skipEnterAnimation: boolean;
  onExited: () => void;
}

function useMountedSheetCallbacks(
  dismissible: boolean,
  onDismiss: (() => void) | undefined,
  onEscape: (() => void) | undefined,
  onExited: () => void,
) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const onEscapeRef = useRef(() => {});
  onEscapeRef.current = () => {
    if (onEscape) {
      onEscape();
    } else if (dismissible) {
      onDismissRef.current?.();
    }
  };
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;
  const handleSwipeDismiss = useCallback(() => {
    if (dismissible) {
      onDismissRef.current?.();
    }
  }, [dismissible]);
  return { onDismissRef, onEscapeRef, onExitedRef, handleSwipeDismiss };
}

function useMountedSheetFocus(
  open: boolean,
  isTop: boolean,
  resolvedRef: RefObject<HTMLDivElement | null>,
) {
  const focusedRef = useRef(false);
  useLayoutEffect(() => {
    if (!open) {
      focusedRef.current = false;
      return;
    }
    if (isTop && !focusedRef.current) {
      focusedRef.current = true;
      focusSheetInitial(resolvedRef.current);
    }
  }, [open, isTop, resolvedRef]);
}

interface MountedSheetEffectsParams {
  id: string;
  open: boolean;
  immediate: boolean;
  layer: 'default' | 'top';
  resolvedRef: RefObject<HTMLDivElement | null>;
  onEscapeRef: { current: () => void };
  onExitedRef: { current: () => void };
  setShown: (next: boolean) => void;
  setBackdropInstant: (next: boolean) => void;
}

function useMountedSheetEffects({
  id,
  open,
  immediate,
  layer,
  resolvedRef,
  onEscapeRef,
  onExitedRef,
  setShown,
  setBackdropInstant,
}: MountedSheetEffectsParams) {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const immediateRef = useRef(immediate);
  immediateRef.current = immediate;

  useEffect(() => {
    updateModalSheetEscape(id, () => onEscapeRef.current());
  });

  useLayoutEffect(() => {
    const sheet = resolvedRef.current;
    if (open) {
      if (!previousFocusRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      const { inheritedBackdrop } = registerModalSheet({
        sheet,
        id,
        layer,
        onEscape: () => onEscapeRef.current(),
      });
      setBackdropInstant(inheritedBackdrop || immediateRef.current);
      clearSheetInlineStyle(sheet);
      if (immediateRef.current || prefersReducedMotion()) {
        setShown(true);
        return undefined;
      }
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setShown(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    // Clearing an ID via a JSX property leaves id="" in the DOM. An exiting
    // sheet must surrender those identifiers before another sheet can open.
    sheet?.removeAttribute('id');
    sheet?.querySelectorAll('[id=""]').forEach((node) => node.removeAttribute('id'));
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    unregisterModalSheet(id);
    setBackdropInstant(false);
    // A parent sheet stays inert until it renders the updated modal stack.
    if (prev?.closest('[inert]')) {
      requestAnimationFrame(() => restorePreviousFocus(prev, sheet));
    } else {
      restorePreviousFocus(prev, sheet);
    }

    const finalize = () => {
      clearSheetInlineStyle(sheet);
      onExitedRef.current();
    };

    if (immediateRef.current || prefersReducedMotion()) {
      finalize();
      return undefined;
    }

    // Preserve any live swipe drag offset as the starting point of the close transition.
    void sheet?.getBoundingClientRect();
    clearSheetInlineStyle(sheet);
    setShown(false);
    return waitForCloseTransition(sheet, finalize);
  }, [id, open, layer, resolvedRef, onEscapeRef, onExitedRef, setShown, setBackdropInstant]);

  useLayoutEffect(() => () => unregisterModalSheet(id), [id]);
}

interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy: () => void;
}

function createPlatformCloseWatcher(onClose: () => void): (() => void) | undefined {
  const globalWindow = globalThis as unknown as {
    CloseWatcher?: new () => CloseWatcherLike;
  };
  if (typeof globalWindow.CloseWatcher !== 'function') {
    return undefined;
  }
  try {
    const watcher = new globalWindow.CloseWatcher();
    watcher.onclose = onClose;
    return () => watcher.destroy();
  } catch {
    return undefined;
  }
}

function usePlatformCloseWatcher(enabled: boolean, onEscapeRef: { current: () => void }) {
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    return createPlatformCloseWatcher(() => onEscapeRef.current());
  }, [enabled, onEscapeRef]);
}

function MountedModalSheet({
  id,
  open,
  immediate = false,
  layer = 'default',
  dismissible = true,
  swipeEnabled = true,
  useCloseWatcher = false,
  skipEnterAnimation,
  className,
  ariaLabel,
  ariaLabelledBy,
  sheetRef,
  onDismiss,
  onEscape,
  onExited,
  children,
}: MountedModalSheetProps) {
  void modalStackVersion.value;
  const fallbackRef = useRef<HTMLDivElement>(null);
  const resolvedRef = sheetRef ?? fallbackRef;
  const backdropDownRef = useRef(false);

  const [shown, setShown] = useState(skipEnterAnimation || immediate || prefersReducedMotion());
  const [backdropInstant, setBackdropInstant] = useState(immediate && open);

  const { onDismissRef, onEscapeRef, onExitedRef, handleSwipeDismiss } = useMountedSheetCallbacks(
    dismissible,
    onDismiss,
    onEscape,
    onExited,
  );

  useMountedSheetEffects({
    id,
    open,
    immediate,
    layer,
    resolvedRef,
    onEscapeRef,
    onExitedRef,
    setShown,
    setBackdropInstant,
  });

  useSheetSwipeDismiss(resolvedRef, open && dismissible && swipeEnabled, handleSwipeDismiss);
  usePlatformCloseWatcher(open && dismissible && useCloseWatcher, onEscapeRef);

  const isTop = isTopModalSheet(id);
  const backdropOwner = ownsSheetBackdrop(id, layer, open);
  useMountedSheetFocus(open, isTop, resolvedRef);

  return (
    <div
      class={cx(modalRoot, layer === 'top' && modalRootTop)}
      data-modal-root="true"
      data-shown={shown ? 'true' : 'false'}
      data-sheet-closing={open ? 'false' : 'true'}
      data-backdrop-owner={backdropOwner ? 'true' : 'false'}
      data-backdrop-instant={backdropInstant ? 'true' : 'false'}
      inert={!open || !isTop}
    >
      <ModalBackdrop
        aria-hidden="true"
        onPointerDown={() => {
          backdropDownRef.current = dismissible;
        }}
        onClick={() => {
          const started = backdropDownRef.current;
          backdropDownRef.current = false;
          if (started && dismissible && open) {
            onDismissRef.current?.();
          }
        }}
      />
      <ModalSurface
        ref={resolvedRef}
        id={open ? id : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={open ? ariaLabelledBy : undefined}
        tabIndex={-1}
        class={cx(className, !open && 'closing')}
        data-sheet-open={open ? 'true' : 'false'}
      >
        {children}
      </ModalSurface>
    </div>
  );
}

export function ModalSheet(props: ModalSheetProps) {
  const [mounted, setMounted] = useState(props.open);
  const initialOpenRef = useRef(props.open);
  const prevResetKeyRef = useRef(props.resetKey);

  if (!props.open) {
    initialOpenRef.current = false;
  }
  if (props.open && !mounted) {
    setMounted(true);
  }
  if (prevResetKeyRef.current !== props.resetKey) {
    prevResetKeyRef.current = props.resetKey;
    if (!props.open && mounted) {
      setMounted(false);
    }
  }

  const onAfterCloseRef = useRef(props.onAfterClose);
  onAfterCloseRef.current = props.onAfterClose;
  const handleExited = useCallback(() => {
    setMounted(false);
    onAfterCloseRef.current?.();
  }, []);

  if (!mounted) {
    return null;
  }

  return (
    <MountedModalSheet
      {...props}
      skipEnterAnimation={initialOpenRef.current}
      onExited={handleExited}
    />
  );
}
