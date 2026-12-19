import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { useEffect, useRef } from 'preact/hooks';

const REDUCED_MOTION_MEDIA = '(prefers-reduced-motion: reduce)';
const DRAG_START_PX = 8;
const DISMISS_DISTANCE_PX = 104;
const DISMISS_VELOCITY_DISTANCE_PX = 48;
const DISMISS_VELOCITY_PX_PER_MS = 0.5;
const VELOCITY_WINDOW_MS = 100;
const SNAP_BACK_MS = 240;
const SNAP_BACK_EASING = 'cubic-bezier(0.25, 0.9, 0.35, 1)';
const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, summary, [role="button"], [role="option"]';

interface VelocitySample {
  y: number;
  time: number;
}

interface DragState {
  pointerId: number | null;
  handle: HTMLElement | null;
  dragging: boolean;
  rejected: boolean;
  startX: number;
  startY: number;
  lastDy: number;
  samples: VelocitySample[];
  snapAnim: Animation | null;
}

function createDragState(): DragState {
  return {
    pointerId: null,
    handle: null,
    dragging: false,
    rejected: false,
    startX: 0,
    startY: 0,
    lastDy: 0,
    samples: [],
    snapAnim: null,
  };
}

const mobileMediaQuery = typeof matchMedia === 'function' ? matchMedia(MOBILE_MEDIA) : null;
const reducedMotionMediaQuery =
  typeof matchMedia === 'function' ? matchMedia(REDUCED_MOTION_MEDIA) : null;

function isMobileTouchSheet(): boolean {
  return mobileMediaQuery?.matches ?? false;
}

function prefersReducedMotion(): boolean {
  return reducedMotionMediaQuery?.matches ?? false;
}

function findDragHandle(target: EventTarget | null, sheet: HTMLElement): HTMLElement | null {
  if (!(target instanceof Element)) {
    return null;
  }
  if (target.closest(INTERACTIVE_SELECTOR)) {
    return null;
  }
  const handle = target.closest<HTMLElement>('[data-sheet-handle]');
  return handle && sheet.contains(handle) ? handle : null;
}

function releaseCapture(handle: HTMLElement | null, pointerId: number | null) {
  if (!handle || pointerId === null) {
    return;
  }
  try {
    if (handle.hasPointerCapture(pointerId)) {
      handle.releasePointerCapture(pointerId);
    }
  } catch {
    /* Capture already released by browser. */
  }
}

function computeRecentVelocity(samples: VelocitySample[], now: number, currentY: number): number {
  const cutoff = now - VELOCITY_WINDOW_MS;
  let anchor = samples[0];
  for (const sample of samples) {
    if (sample.time >= cutoff) {
      anchor = sample;
      break;
    }
  }
  if (!anchor) {
    return 0;
  }
  const dt = now - anchor.time;
  return dt > 0 ? (currentY - anchor.y) / dt : 0;
}

function springSheetBack(sheet: HTMLElement, state: DragState, dy: number) {
  state.snapAnim?.cancel();
  state.snapAnim = null;
  sheet.style.transform = '';
  sheet.style.transition = '';
  sheet.style.willChange = '';
  if (prefersReducedMotion() || typeof sheet.animate !== 'function' || dy <= 0) {
    return;
  }
  const anim = sheet.animate(
    [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
    { duration: SNAP_BACK_MS, easing: SNAP_BACK_EASING },
  );
  state.snapAnim = anim;
  void anim.finished
    .then(() => {
      if (state.snapAnim === anim) {
        anim.cancel();
        state.snapAnim = null;
      }
    })
    .catch(() => {});
}

function clearTracking(state: DragState) {
  releaseCapture(state.handle, state.pointerId);
  state.pointerId = null;
  state.handle = null;
  state.dragging = false;
  state.rejected = false;
  state.lastDy = 0;
  state.samples = [];
}

function finishDragGesture(
  sheet: HTMLElement,
  state: DragState,
  onDismissRef: { current: () => void },
  cancelled: boolean,
) {
  if (state.pointerId === null) {
    return;
  }
  const { dragging, lastDy, samples, startY } = state;
  const velocity = computeRecentVelocity(samples, performance.now(), startY + lastDy);
  clearTracking(state);
  if (!dragging) {
    return;
  }
  const dismiss =
    !cancelled &&
    (lastDy >= DISMISS_DISTANCE_PX ||
      (lastDy >= DISMISS_VELOCITY_DISTANCE_PX && velocity >= DISMISS_VELOCITY_PX_PER_MS));
  if (dismiss) {
    onDismissRef.current();
  } else {
    springSheetBack(sheet, state, lastDy);
  }
}

function handlePointerMove(sheet: HTMLElement, state: DragState, event: PointerEvent) {
  if (event.pointerId !== state.pointerId || state.rejected) {
    return;
  }
  const dx = event.clientX - state.startX;
  const dy = event.clientY - state.startY;
  if (!state.dragging) {
    if ((Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > DRAG_START_PX) || dy < -DRAG_START_PX) {
      state.rejected = true;
      releaseCapture(state.handle, state.pointerId);
      return;
    }
    if (dy <= DRAG_START_PX) {
      return;
    }
    state.dragging = true;
    for (const running of sheet.getAnimations()) {
      running.cancel();
    }
    sheet.style.transition = 'none';
    sheet.style.willChange = 'transform';
  }
  state.lastDy = Math.max(0, dy);
  state.samples.push({ y: event.clientY, time: performance.now() });
  if (state.samples.length > 8) {
    state.samples.shift();
  }
  sheet.style.transform = `translate3d(0, ${state.lastDy}px, 0)`;
}

function attachSwipeHandlers(
  sheet: HTMLElement,
  onDismissRef: { current: () => void },
): () => void {
  const state = createDragState();

  const onPointerDown = (event: PointerEvent) => {
    if (!isMobileTouchSheet() || event.pointerType === 'mouse') {
      return;
    }
    if (!event.isPrimary) {
      finishDragGesture(sheet, state, onDismissRef, true);
      return;
    }
    const handle = findDragHandle(event.target, sheet);
    if (!handle) {
      return;
    }
    if (state.pointerId !== null) {
      finishDragGesture(sheet, state, onDismissRef, true);
    }
    state.snapAnim?.cancel();
    state.snapAnim = null;
    state.pointerId = event.pointerId;
    state.handle = handle;
    state.dragging = false;
    state.rejected = false;
    state.startX = event.clientX;
    state.startY = event.clientY;
    state.lastDy = 0;
    state.samples = [{ y: event.clientY, time: performance.now() }];
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* Fallback if capture is unavailable. */
    }
  };

  const onPointerMove = (event: PointerEvent) => handlePointerMove(sheet, state, event);
  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId === state.pointerId) {
      finishDragGesture(sheet, state, onDismissRef, false);
    }
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === state.pointerId) {
      finishDragGesture(sheet, state, onDismissRef, true);
    }
  };

  sheet.addEventListener('pointerdown', onPointerDown);
  sheet.addEventListener('pointermove', onPointerMove);
  sheet.addEventListener('pointerup', onPointerEnd);
  sheet.addEventListener('pointercancel', onPointerCancel);
  sheet.addEventListener('lostpointercapture', onPointerCancel);
  return () => {
    const wasDragging = state.dragging;
    state.snapAnim?.cancel();
    state.snapAnim = null;
    clearTracking(state);
    if (wasDragging) {
      sheet.style.transform = '';
      sheet.style.transition = '';
      sheet.style.willChange = '';
    }
    sheet.removeEventListener('pointerdown', onPointerDown);
    sheet.removeEventListener('pointermove', onPointerMove);
    sheet.removeEventListener('pointerup', onPointerEnd);
    sheet.removeEventListener('pointercancel', onPointerCancel);
    sheet.removeEventListener('lostpointercapture', onPointerCancel);
  };
}

export function useSheetSwipeDismiss(
  sheetRef: { current: HTMLElement | null },
  active: boolean,
  onDismiss: () => void,
) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!active || !sheet) {
      return undefined;
    }
    return attachSwipeHandlers(sheet, onDismissRef);
  }, [sheetRef, active]);
}
