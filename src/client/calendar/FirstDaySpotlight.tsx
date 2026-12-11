import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/register.js';
import {
  hasOpenModalSheet,
  isTopModalSheet,
  registerModalSheet,
  unregisterModalSheet,
  updateModalSheetEscape,
} from '../ui/modal-stack.js';
import { RouteLink } from '../ui/RouteLink.js';
import { HIGHLIGHT_OPTIONS, type OnboardingHighlight } from './FirstDayGuide.js';
import * as styles from './FirstDaySpotlight.styles.js';
import type { Route } from './model.js';

interface SpotlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CUTOUT_PADDING = 6;
const CARD_WIDTH = 336;
const CARD_HEIGHT_ESTIMATE = 196;
const VIEWPORT_MARGIN = 16;
const SCROLL_TRACK_MS = 480;

function targetElements(
  highlight: OnboardingHighlight,
  spotlightWeekIso: string | null,
): HTMLElement[] {
  if (highlight === 'review') {
    const targets: HTMLElement[] = [];
    const monthLink = document.getElementById('month-link');
    if (monthLink) {
      targets.push(monthLink);
    }
    if (spotlightWeekIso) {
      const weekLink = document.querySelector<HTMLElement>(
        `#dates .week-bookmark[data-week="${spotlightWeekIso}"]`,
      );
      if (weekLink) {
        targets.push(weekLink);
      }
    }
    return targets;
  }
  const id = highlight === 'rubric' ? 'rubric-link' : 'connections-trigger';
  const node = document.getElementById(id);
  return node ? [node] : [];
}

function measureRects(targets: readonly HTMLElement[]): SpotlightRect[] {
  return targets
    .map((node) => node.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => ({
      x: Math.max(4, rect.left - CUTOUT_PADDING),
      y: Math.max(4, rect.top - CUTOUT_PADDING),
      width: rect.width + CUTOUT_PADDING * 2,
      height: rect.height + CUTOUT_PADDING * 2,
    }));
}

function computeCardPosition(
  rects: readonly SpotlightRect[],
  highlight: OnboardingHighlight,
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const primary = rects[0];
  if (!primary) {
    return {
      left: Math.max(VIEWPORT_MARGIN, (vw - CARD_WIDTH) / 2),
      top: Math.max(VIEWPORT_MARGIN, (vh - CARD_HEIGHT_ESTIMATE) / 2),
    };
  }
  const preferredLeft =
    highlight === 'review'
      ? primary.x + primary.width + 18
      : primary.x + primary.width - CARD_WIDTH;
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(preferredLeft, vw - CARD_WIDTH - VIEWPORT_MARGIN),
  );
  const belowTop = primary.y + primary.height + 14;
  const top =
    belowTop + CARD_HEIGHT_ESTIMATE <= vh - VIEWPORT_MARGIN
      ? belowTop
      : Math.max(VIEWPORT_MARGIN, primary.y - CARD_HEIGHT_ESTIMATE - 14);
  return { left, top };
}

function useSpotlightTracking(
  open: boolean,
  activeHighlight: OnboardingHighlight,
  spotlightWeekIso: string | null,
) {
  const [rects, setRects] = useState<SpotlightRect[]>([]);

  useLayoutEffect(() => {
    if (!open) {
      setRects([]);
      return undefined;
    }
    const primary = targetElements(activeHighlight, spotlightWeekIso)[0];
    if (primary) {
      const box = primary.getBoundingClientRect();
      if (box.top < 20 || box.bottom > window.innerHeight - 230) {
        const reduced =
          typeof matchMedia === 'function' &&
          matchMedia('(prefers-reduced-motion: reduce)').matches;
        primary.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      }
    }
    const sameRects = (a: SpotlightRect[], b: SpotlightRect[]): boolean =>
      a.length === b.length &&
      a.every(
        (rect, i) =>
          Math.abs(rect.x - b[i]!.x) < 0.5 &&
          Math.abs(rect.y - b[i]!.y) < 0.5 &&
          Math.abs(rect.width - b[i]!.width) < 0.5 &&
          Math.abs(rect.height - b[i]!.height) < 0.5,
      );
    const update = () => {
      const next = measureRects(targetElements(activeHighlight, spotlightWeekIso));
      setRects((prev) => (sameRects(prev, next) ? prev : next));
    };
    update();
    const startedAt = performance.now();
    let rafId = 0;
    const track = () => {
      update();
      if (performance.now() - startedAt < SCROLL_TRACK_MS) {
        rafId = requestAnimationFrame(track);
      }
    };
    rafId = requestAnimationFrame(track);
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('scroll', update, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, activeHighlight, spotlightWeekIso]);

  return rects;
}

function SpotlightMask({
  rects,
  onClose,
}: {
  rects: readonly SpotlightRect[];
  onClose: () => void;
}) {
  return (
    <svg class={styles.spotlightSvg} aria-hidden="true" onClick={onClose}>
      <defs>
        <mask id="first-day-spotlight-mask">
          <rect width="100%" height="100%" fill="white" />
          {rects.map((rect, index) => (
            <rect
              key={index}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx="12"
              ry="12"
              fill="black"
            />
          ))}
        </mask>
      </defs>
      <rect
        width="100%"
        height="100%"
        fill="rgba(20, 31, 22, 0.48)"
        mask="url(#first-day-spotlight-mask)"
      />
      {rects.map((rect, index) => (
        <rect
          key={index}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          rx="12"
          ry="12"
          class={styles.spotlightRing}
        />
      ))}
    </svg>
  );
}

function SpotlightPreviewLinks({
  highlight,
  monthRoute,
  weekRoute,
  rubricRoute,
  onOpenConnections,
  onClose,
}: {
  highlight: OnboardingHighlight;
  monthRoute: Route;
  weekRoute: Route;
  rubricRoute: Route;
  onOpenConnections: () => void;
  onClose: () => void;
}) {
  return (
    <div class={styles.spotlightPreviewGroup}>
      {highlight === 'review' && (
        <>
          <RouteLink route={monthRoute} className={styles.spotlightSecondaryButton}>
            {t('Month')}
          </RouteLink>
          <RouteLink route={weekRoute} className={styles.spotlightSecondaryButton}>
            {t('Week')}
          </RouteLink>
        </>
      )}
      {highlight === 'rubric' && (
        <RouteLink route={rubricRoute} className={styles.spotlightSecondaryButton}>
          {t('Scoring guide')}
        </RouteLink>
      )}
      {highlight === 'connections' && (
        <button
          type="button"
          class={styles.spotlightSecondaryButton}
          onClick={() => {
            onClose();
            onOpenConnections();
          }}
        >
          {t('Connections')}
        </button>
      )}
    </div>
  );
}

export interface FirstDaySpotlightProps {
  open: boolean;
  activeHighlight: OnboardingHighlight;
  spotlightWeekIso: string | null;
  monthRoute: Route;
  weekRoute: Route;
  rubricRoute: Route;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onOpenConnections: () => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapSpotlightTab(event: KeyboardEvent, card: HTMLDivElement | null) {
  if (!card) {
    return;
  }
  const focusable = [...card.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
  if (!focusable.length) {
    event.preventDefault();
    card.focus({ preventScroll: true });
    return;
  }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !card.contains(active))) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && (active === last || !card.contains(active))) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function useSpotlightModalFocus(open: boolean, cardRef: { current: HTMLDivElement | null }) {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target =
      cardRef.current?.querySelector<HTMLElement>('#first-day-spotlight-next') ?? cardRef.current;
    target?.focus({ preventScroll: true });
    return () => {
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, cardRef]);
}

const SPOTLIGHT_MODAL_ID = 'first-day-spotlight';

function useSpotlightKeyboard(
  open: boolean,
  cardRef: { current: HTMLDivElement | null },
  prevStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined,
  nextStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined,
  onSelectHighlight: (highlight: OnboardingHighlight) => void,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    registerModalSheet({
      id: SPOTLIGHT_MODAL_ID,
      layer: 'default',
      inertBackground: false,
      ownsBackdrop: false,
      onEscape: () => onCloseRef.current(),
    });
    return () => unregisterModalSheet(SPOTLIGHT_MODAL_ID);
  }, [open]);

  useEffect(() => {
    if (open) {
      updateModalSheetEscape(SPOTLIGHT_MODAL_ID, () => onCloseRef.current());
    }
  });

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (hasOpenModalSheet() || !isTopModalSheet(SPOTLIGHT_MODAL_ID)) {
        return;
      }
      if (event.key === 'Tab') {
        trapSpotlightTab(event, cardRef.current);
      } else if (event.key === 'ArrowRight' && nextStep) {
        event.preventDefault();
        onSelectHighlight(nextStep.id);
      } else if (event.key === 'ArrowLeft' && prevStep) {
        event.preventDefault();
        onSelectHighlight(prevStep.id);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, cardRef, prevStep, nextStep, onSelectHighlight]);
}

function SpotlightNavButtons({
  prevStep,
  nextStep,
  onSelectHighlight,
  onClose,
}: {
  prevStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined;
  nextStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onClose: () => void;
}) {
  return (
    <div class={styles.spotlightNavGroup}>
      {prevStep && (
        <button
          id="first-day-spotlight-prev"
          type="button"
          class={styles.spotlightSecondaryButton}
          onClick={() => onSelectHighlight(prevStep.id)}
        >
          {t('Back')}
        </button>
      )}
      <button
        id="first-day-spotlight-next"
        type="button"
        class={styles.spotlightPrimaryButton}
        onClick={() => (nextStep ? onSelectHighlight(nextStep.id) : onClose())}
      >
        {nextStep ? t('Next') : t('Done')}
      </button>
    </div>
  );
}

const SPOTLIGHT_OPEN_MS = 280;
const SPOTLIGHT_CLOSE_MS = 230;
const SPOTLIGHT_OPEN_EASING = 'cubic-bezier(0.25, 0.9, 0.35, 1)';
const SPOTLIGHT_CLOSE_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

function animateSpotlightOpen(overlay: HTMLDivElement, card: HTMLDivElement): () => void {
  const overlayAnim = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 240,
    easing: 'ease-out',
    fill: 'both',
  });
  const cardAnim = card.animate(
    [
      { opacity: 0, transform: 'translate3d(0, 18px, 0) scale(0.96)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
    ],
    { duration: SPOTLIGHT_OPEN_MS, easing: SPOTLIGHT_OPEN_EASING, fill: 'both' },
  );
  overlayAnim.pause();
  cardAnim.pause();
  let cancelled = false;
  let raf2 = 0;
  const raf1 = requestAnimationFrame(() => {
    raf2 = requestAnimationFrame(() => {
      if (!cancelled) {
        overlayAnim.play();
        cardAnim.play();
      }
    });
  });
  void Promise.allSettled([overlayAnim.finished, cardAnim.finished]).then(() => {
    if (!cancelled) {
      overlayAnim.cancel();
      cardAnim.cancel();
    }
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(raf1);
    cancelAnimationFrame(raf2);
    overlayAnim.cancel();
    cardAnim.cancel();
  };
}

function animateSpotlightClose(
  overlay: HTMLDivElement,
  card: HTMLDivElement,
  onFinished: () => void,
): () => void {
  const overlayAnim = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: SPOTLIGHT_CLOSE_MS,
    easing: SPOTLIGHT_CLOSE_EASING,
    fill: 'forwards',
  });
  const cardAnim = card.animate(
    [
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.96)' },
    ],
    { duration: SPOTLIGHT_CLOSE_MS, easing: SPOTLIGHT_CLOSE_EASING, fill: 'forwards' },
  );
  overlayAnim.pause();
  cardAnim.pause();
  let settled = false;
  const finish = () => {
    if (settled) {
      return;
    }
    settled = true;
    cancelAnimationFrame(rafId);
    clearTimeout(timer);
    overlayAnim.cancel();
    cardAnim.cancel();
    onFinished();
  };
  const rafId = requestAnimationFrame(() => {
    if (!settled) {
      overlayAnim.play();
      cardAnim.play();
    }
  });
  void overlayAnim.finished.then(finish).catch(() => {});
  const timer = setTimeout(finish, SPOTLIGHT_CLOSE_MS + 180);
  return () => {
    settled = true;
    cancelAnimationFrame(rafId);
    clearTimeout(timer);
    overlayAnim.cancel();
    cardAnim.cancel();
  };
}

function useSpotlightVisibility(
  open: boolean,
  overlayRef: { current: HTMLDivElement | null },
  cardRef: { current: HTMLDivElement | null },
) {
  const [rendered, setRendered] = useState(open);
  const animatedOpenRef = useRef(false);
  const animCleanupRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (open) {
      setRendered(true);
    }
  }, [open]);

  useLayoutEffect(() => {
    return () => {
      animCleanupRef.current?.();
      animCleanupRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const card = cardRef.current;
    const reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!overlay || !card) {
      return;
    }
    if (reduced || typeof overlay.animate !== 'function') {
      animCleanupRef.current?.();
      animCleanupRef.current = null;
      animatedOpenRef.current = open;
      if (!open) {
        setRendered(false);
      }
      return;
    }
    if (open && !animatedOpenRef.current) {
      animCleanupRef.current?.();
      animatedOpenRef.current = true;
      animCleanupRef.current = animateSpotlightOpen(overlay, card);
    } else if (!open && animatedOpenRef.current) {
      animCleanupRef.current?.();
      animatedOpenRef.current = false;
      animCleanupRef.current = animateSpotlightClose(overlay, card, () => {
        animCleanupRef.current = null;
        setRendered(false);
      });
    }
  }, [open, rendered, overlayRef, cardRef]);

  return rendered;
}

export function FirstDaySpotlight({
  open,
  activeHighlight,
  spotlightWeekIso,
  monthRoute,
  weekRoute,
  rubricRoute,
  onSelectHighlight,
  onOpenConnections,
  onClose,
}: FirstDaySpotlightProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const rendered = useSpotlightVisibility(open, overlayRef, cardRef);
  const rects = useSpotlightTracking(open || rendered, activeHighlight, spotlightWeekIso);
  const stepIndex = Math.max(
    0,
    HIGHLIGHT_OPTIONS.findIndex((item) => item.id === activeHighlight),
  );
  const current = HIGHLIGHT_OPTIONS[stepIndex] ?? HIGHLIGHT_OPTIONS[0];
  const prevStep = stepIndex > 0 ? HIGHLIGHT_OPTIONS[stepIndex - 1] : undefined;
  const nextStep = HIGHLIGHT_OPTIONS[stepIndex + 1];

  useSpotlightModalFocus(open, cardRef);
  useSpotlightKeyboard(open, cardRef, prevStep, nextStep, onSelectHighlight, onClose);

  if ((!open && !rendered) || !current) {
    return null;
  }

  const pos = computeCardPosition(rects, activeHighlight);

  return (
    <div
      ref={overlayRef}
      id="first-day-spotlight-overlay"
      class={styles.spotlightOverlay}
      data-closing={!open ? 'true' : undefined}
    >
      <SpotlightMask rects={rects} onClose={onClose} />
      <div
        ref={cardRef}
        id="first-day-spotlight-card"
        class={styles.spotlightCard}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-day-spotlight-title"
        tabIndex={-1}
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      >
        <div class={styles.spotlightHeader}>
          <div class={styles.spotlightTitleGroup}>
            <span class={styles.spotlightStepBadge}>
              {stepIndex + 1} / {HIGHLIGHT_OPTIONS.length}
            </span>
            <h3 id="first-day-spotlight-title">{t(current.label)}</h3>
          </div>
          <button
            id="first-day-spotlight-close"
            type="button"
            class={styles.spotlightClose}
            aria-label={t('Close')}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p class={styles.spotlightBody}>{t(current.body)}</p>
        <div class={styles.spotlightFooter}>
          <SpotlightPreviewLinks
            highlight={current.id}
            monthRoute={monthRoute}
            weekRoute={weekRoute}
            rubricRoute={rubricRoute}
            onOpenConnections={onOpenConnections}
            onClose={onClose}
          />
          <SpotlightNavButtons
            prevStep={prevStep}
            nextStep={nextStep}
            onSelectHighlight={onSelectHighlight}
            onClose={onClose}
          />
        </div>
      </div>
    </div>
  );
}
