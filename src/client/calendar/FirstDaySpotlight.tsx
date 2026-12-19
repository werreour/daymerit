import { MOBILE_WIDTH } from '../../browser/styles/breakpoints.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n/register.js';
import {
  hasOpenModalSheet,
  isTopModalSheet,
  registerModalSheet,
  unregisterModalSheet,
} from '../ui/modal-stack.js';
import { ExampleButtons, type TourExample } from './FirstDayExamples.js';
import { HIGHLIGHT_OPTIONS, type OnboardingHighlight } from './FirstDayGuide.js';
import {
  SpotlightBody,
  SpotlightCard,
  SpotlightFooter,
  SpotlightNavGroup,
  SpotlightOverlay,
  SpotlightPreviewGroup,
  SpotlightPrimaryButton,
  SpotlightRing,
  spotlightSecondaryButton,
  SpotlightStepBadge,
  SpotlightSvg,
  SpotlightTitleGroup,
  StepCopy,
} from './FirstDaySpotlight.styles.js';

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
  if (highlight === 'finish') {
    const target =
      document.getElementById('first-day-replay') ?? document.getElementById('settings-trigger');
    return target ? [target] : [];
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
  const calendarEdge =
    highlight === 'review'
      ? document.getElementById('calendar-widget')?.getBoundingClientRect().right
      : undefined;
  const rightEdge =
    calendarEdge && calendarEdge + 18 + CARD_WIDTH + VIEWPORT_MARGIN <= vw
      ? calendarEdge
      : Math.max(...rects.map((rect) => rect.x + rect.width));
  const leftEdge = Math.min(...rects.map((rect) => rect.x));
  const beside =
    rightEdge + 18 + CARD_WIDTH + VIEWPORT_MARGIN <= vw
      ? rightEdge + 18
      : leftEdge - CARD_WIDTH - 18;
  const preferredLeft = highlight === 'review' ? beside : primary.x + primary.width - CARD_WIDTH;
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
    const targets = targetElements(activeHighlight, spotlightWeekIso);
    const card = document.getElementById('first-day-spotlight-card');
    const reveal = () => {
      const first = targets.at(0)?.getBoundingClientRect();
      if (!first || !card) {
        return;
      }
      const top = first.top - VIEWPORT_MARGIN;
      const bottom = targets.at(-1)?.getBoundingClientRect().bottom ?? first.bottom;
      const available = window.innerWidth <= MOBILE_WIDTH ? card.offsetTop : window.innerHeight;
      const overflow = bottom + VIEWPORT_MARGIN - available;
      if (top < 0 || overflow > 0) {
        window.scrollBy({ top: Math.min(top, Math.max(0, overflow)), behavior: 'instant' });
      }
    };
    const observer = new ResizeObserver(reveal);
    if (card) {
      observer.observe(card);
    }
    reveal();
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
      observer.disconnect();
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, activeHighlight, spotlightWeekIso]);

  return rects;
}

function SpotlightMask({ rects }: { rects: readonly SpotlightRect[] }) {
  return (
    <SpotlightSvg aria-hidden="true">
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
      <rect width="100%" height="100%" fill="var(--scrim)" mask="url(#first-day-spotlight-mask)" />
      {rects.map((rect, index) => (
        <SpotlightRing
          key={index}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          rx="12"
          ry="12"
        />
      ))}
    </SpotlightSvg>
  );
}

export interface FirstDaySpotlightProps {
  open: boolean;
  hasReplayButton: boolean;
  example: TourExample | null;
  onExample: (example: TourExample | null) => void;
  activeHighlight: OnboardingHighlight;
  spotlightWeekIso: string | null;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onDone: () => void;
  onClosed: (interrupted: boolean) => void;
}

function useSpotlightModalFocus(
  open: boolean,
  example: TourExample | null,
  finishWithIcon: boolean,
  cardRef: { current: HTMLDivElement | null },
) {
  const previousExample = useRef<TourExample | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Restore focus before the next key event can move it elsewhere during exit.
  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, cardRef]);

  useEffect(() => {
    const last = previousExample.current;
    previousExample.current = open ? example : null;
    if (!open || example || !cardRef.current) {
      return;
    }
    const card = cardRef.current;
    if (finishWithIcon) {
      document.getElementById('first-day-replay')?.focus({ preventScroll: true });
      return;
    }
    const stepTarget = last ? `#tour-preview-${last}` : '#first-day-spotlight-next';
    const target = card.querySelector<HTMLElement>(stepTarget);
    (target ?? card).focus({ preventScroll: true });
  }, [open, example, finishWithIcon, cardRef]);
}

const SPOTLIGHT_MODAL_ID = 'first-day-spotlight';

function useSpotlightKeyboard(
  open: boolean,
  cardRef: { current: HTMLDivElement | null },
  prevStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined,
  nextStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined,
  onSelectHighlight: (highlight: OnboardingHighlight) => void,
) {
  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    registerModalSheet({
      id: SPOTLIGHT_MODAL_ID,
      layer: 'default',
      inertBackground: false,
      ownsBackdrop: false,
      sheet: cardRef.current,
      onEscape: () => {
        // The tour requires explicit completion on the last step.
      },
    });
    return () => unregisterModalSheet(SPOTLIGHT_MODAL_ID);
  }, [open, cardRef]);

  useLayoutEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (hasOpenModalSheet() || !isTopModalSheet(SPOTLIGHT_MODAL_ID)) {
        return;
      }
      // The final dialog owns the top-bar button, which sits outside its DOM subtree.
      if (event.key === 'Tab' && !nextStep && cardRef.current?.hasAttribute('aria-owns')) {
        const replay = document.getElementById('first-day-replay');
        const back = document.getElementById('first-day-spotlight-prev');
        event.preventDefault();
        (document.activeElement === replay ? back : replay)?.focus();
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
  }, [open, prevStep, nextStep, onSelectHighlight, cardRef]);
}

function SpotlightNavButtons({
  prevStep,
  nextStep,
  onSelectHighlight,
  onDone,
}: {
  prevStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined;
  nextStep: (typeof HIGHLIGHT_OPTIONS)[number] | undefined;
  onSelectHighlight: (highlight: OnboardingHighlight) => void;
  onDone: (() => void) | undefined;
}) {
  return (
    <SpotlightNavGroup>
      {prevStep && (
        <button
          id="first-day-spotlight-prev"
          type="button"
          class={spotlightSecondaryButton}
          onClick={() => onSelectHighlight(prevStep.id)}
        >
          {t('Back')}
        </button>
      )}
      {(nextStep || onDone) && (
        <SpotlightPrimaryButton
          id="first-day-spotlight-next"
          type="button"
          onClick={nextStep ? () => onSelectHighlight(nextStep.id) : onDone}
        >
          {nextStep ? t('Next') : t('Done')}
        </SpotlightPrimaryButton>
      )}
    </SpotlightNavGroup>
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
    if (!overlay || !card || reduced || typeof overlay.animate !== 'function') {
      animCleanupRef.current?.();
      animCleanupRef.current = null;
      animatedOpenRef.current = Boolean(open && overlay && card);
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

function tourSteps(hasReplay: boolean): typeof HIGHLIGHT_OPTIONS {
  return [
    ...HIGHLIGHT_OPTIONS,
    {
      id: 'finish',
      label: 'Replay tour',
      examples: [],
      body: hasReplay
        ? 'Click the replay icon in the top bar to close the tour. Click it again to start over.'
        : 'Click Done to close the tour. You can replay it in Settings.',
    },
  ];
}

function useSpotlightClose(
  open: boolean,
  rendered: boolean,
  onClosed: (interrupted: boolean) => void,
) {
  // Keep the spotlight aligned with its target throughout the exit fade.
  useLayoutEffect(() => {
    if (open) {
      return;
    }
    if (!rendered) {
      onClosed(false);
      return;
    }
    // A new interaction during the fade owns focus and scroll, unless it's Replay.
    const controller = new AbortController();
    const interrupt = (event: Event) => {
      const activate =
        event.type === 'pointerdown' ||
        (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' '));
      if (
        activate &&
        event.target instanceof Element &&
        event.target.closest('#first-day-replay')
      ) {
        return;
      }
      onClosed(true);
    };
    for (const type of ['pointerdown', 'keydown', 'wheel']) {
      document.addEventListener(type, interrupt, {
        capture: true,
        passive: true,
        signal: controller.signal,
      });
    }
    return () => controller.abort();
  }, [open, rendered, onClosed]);
}

export function FirstDaySpotlight({
  open,
  hasReplayButton,
  example,
  onExample,
  activeHighlight,
  spotlightWeekIso,
  onSelectHighlight,
  onDone,
  onClosed,
}: FirstDaySpotlightProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const rendered = useSpotlightVisibility(open && !example, overlayRef, cardRef);
  useSpotlightClose(open, rendered, onClosed);
  const rects = useSpotlightTracking(
    !example && (open || rendered),
    activeHighlight,
    spotlightWeekIso,
  );
  const steps = tourSteps(hasReplayButton);
  const finishWithIcon = activeHighlight === 'finish' && hasReplayButton;
  const stepIndex = Math.max(
    0,
    steps.findIndex((item) => item.id === activeHighlight),
  );
  const current = steps[stepIndex] ?? steps[0];
  const prevStep = stepIndex > 0 ? steps[stepIndex - 1] : undefined;
  const nextStep = steps[stepIndex + 1];

  useSpotlightModalFocus(open, example, finishWithIcon, cardRef);
  useSpotlightKeyboard(open && !example, cardRef, prevStep, nextStep, onSelectHighlight);

  if (example || (!open && !rendered) || !current) {
    return null;
  }

  const pos = computeCardPosition(rects, activeHighlight);

  return (
    <SpotlightOverlay
      ref={overlayRef}
      id="first-day-spotlight-overlay"
      data-closing={!open ? 'true' : undefined}
    >
      <SpotlightMask rects={rects} />
      <SpotlightCard
        ref={cardRef}
        id="first-day-spotlight-card"
        role="dialog"
        aria-modal="true"
        aria-owns={finishWithIcon ? 'first-day-replay' : undefined}
        aria-labelledby="first-day-spotlight-title"
        aria-describedby="first-day-spotlight-description"
        tabIndex={-1}
        style={{ left: `${pos.left}px`, '--card-top': `${pos.top}px` }}
      >
        <SpotlightTitleGroup key={current.id}>
          <SpotlightStepBadge>
            {stepIndex + 1} / {steps.length}
          </SpotlightStepBadge>
          <h3 id="first-day-spotlight-title">{t(current.label)}</h3>
        </SpotlightTitleGroup>
        <SpotlightBody id="first-day-spotlight-description" aria-live="polite" aria-atomic="true">
          <StepCopy key={current.id}>{t(current.body)}</StepCopy>
        </SpotlightBody>
        <SpotlightFooter>
          <SpotlightPreviewGroup>
            <ExampleButtons
              examples={current.examples}
              buttonClass={spotlightSecondaryButton}
              onSelect={onExample}
            />
          </SpotlightPreviewGroup>
          <SpotlightNavButtons
            prevStep={prevStep}
            nextStep={nextStep}
            onSelectHighlight={onSelectHighlight}
            onDone={finishWithIcon ? undefined : onDone}
          />
        </SpotlightFooter>
      </SpotlightCard>
    </SpotlightOverlay>
  );
}
