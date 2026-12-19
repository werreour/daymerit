import { useContext, useEffect, useRef } from 'preact/hooks';
import { MotionContext } from './Actor.js';

// Both the prerender and the reduced-motion version show the complete scores.
// Play the count-up only once, when this example first enters the viewport.
export function useReveal(start: (container: HTMLDivElement) => () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useRef(false);
  const motion = useContext(MotionContext);
  useEffect(() => {
    const element = ref.current;
    if (
      !element ||
      seen.current ||
      typeof IntersectionObserver === 'undefined' ||
      !element.animate
    ) {
      return;
    }
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.intersectionRatio >= 0.2)) {
          observer.disconnect();
          seen.current = true;
          if (motion) {
            stop = start(element);
          }
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      stop?.();
    };
  }, [motion, start]);
  return ref;
}

export function stagger(
  items: NodeListOf<Element>,
  frames: Keyframe[],
  duration: number,
  step: number,
) {
  const animations = Array.from(items, (item, index) =>
    item.animate(frames, {
      duration,
      delay: step * index,
      fill: 'backwards',
      easing: 'cubic-bezier(.15,.83,.3,1)',
    }),
  );
  return () => animations.forEach((animation) => animation.cancel());
}
