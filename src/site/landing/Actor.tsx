import { AnimationFrame } from './Actor.styles.js';
import { createContext, type RefObject } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { landingMedia } from '../../shared/landing-media.js';

export const MotionContext = createContext(false);

export function useLandingMotion() {
  const [running, setRunning] = useState(false);
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setRunning(!reduced.matches);
    sync();
    reduced.addEventListener('change', sync);
    return () => reduced.removeEventListener('change', sync);
  }, []);
  return [running, () => setRunning((value) => !value)] as const;
}

// A VP9 decoder may accept the file but discard its alpha channel.
// All scenes use the same encoding and leave the top left pixel transparent.
let opaqueDecoder = false;
function hasTransparency(clip: HTMLVideoElement) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  try {
    const context = canvas.getContext('2d');
    context?.drawImage(clip, 0, 0, 1, 1, 0, 0, 1, 1);
    const alpha = context?.getImageData(0, 0, 1, 1).data[3];
    if (alpha === 255) {
      opaqueDecoder = true;
    }
    return alpha !== undefined && alpha <= 4;
  } catch {
    return false;
  }
}

function usePlayback(video: RefObject<HTMLVideoElement | null>, source: string) {
  const running = useContext(MotionContext);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const clip = video.current;
    if (
      !running ||
      !clip ||
      !window.IntersectionObserver ||
      !clip.canPlayType('video/webm; codecs="vp9"')
    ) {
      return;
    }
    let inView = false;
    let decoded = false;
    const sync = () => {
      if (opaqueDecoder || !inView || document.hidden) {
        clip.pause();
        return;
      }
      if (!clip.hasAttribute('src')) {
        clip.muted = true;
        clip.preload = 'auto';
        clip.src = source;
      } else if (decoded) {
        void clip.play().catch(() => {
          if (inView && clip.paused) {
            setLive(false);
          }
        });
      }
    };
    const loaded = () => {
      decoded = hasTransparency(clip);
      if (opaqueDecoder) {
        clip.removeAttribute('src');
        clip.load();
        return;
      }
      sync();
    };
    const playing = () => setLive(true);
    const failed = () => setLive(false);
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView = Boolean(entry && entry.intersectionRatio >= 0.1);
        sync();
      },
      { threshold: 0.1 },
    );
    clip.addEventListener('loadeddata', loaded);
    clip.addEventListener('playing', playing);
    clip.addEventListener('error', failed);
    document.addEventListener('visibilitychange', sync);
    if (clip.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      decoded = hasTransparency(clip);
    }
    observer.observe(clip);
    return () => {
      observer.disconnect();
      inView = false;
      clip.removeEventListener('loadeddata', loaded);
      clip.removeEventListener('playing', playing);
      clip.removeEventListener('error', failed);
      document.removeEventListener('visibilitychange', sync);
      clip.pause();
    };
  }, [running, source, video]);
  return live;
}

function ShotScore({ video, score }: { video: RefObject<HTMLVideoElement | null>; score: string }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const clip = video.current;
    if (!clip) {
      return;
    }
    let frame = 0;
    const watch = () => {
      cancelAnimationFrame(frame);
      const time = clip.currentTime;
      setHidden(!clip.paused && (time < 1.3 || time >= 2.8));
      if (!clip.paused) {
        frame = requestAnimationFrame(watch);
      }
    };
    clip.addEventListener('playing', watch);
    clip.addEventListener('pause', watch);
    return () => {
      cancelAnimationFrame(frame);
      clip.removeEventListener('playing', watch);
      clip.removeEventListener('pause', watch);
    };
  }, [video]);
  useEffect(() => {
    const clip = video.current;
    if (clip && !clip.paused && (clip.currentTime > 1.3 || clip.currentTime < 0.32)) {
      clip.currentTime = 0.42;
    }
  }, [score, video]);
  return (
    <div id="score" class={hidden ? 'ink off' : 'ink'} aria-hidden="true">
      {score}
    </div>
  );
}

interface ActorProps {
  name: keyof typeof landingMedia;
  class?: string;
  label?: string;
  score?: string;
}

export function Actor({ name, label, class: extra, score }: ActorProps) {
  const { poster, source, width, height } = landingMedia[name];
  const video = useRef<HTMLVideoElement>(null);
  const live = usePlayback(video, source);
  return (
    <>
      <AnimationFrame
        data-actor={name}
        class={[extra, live && 'live'].filter(Boolean).join(' ')}
        aria-label={label}
        aria-hidden={!label}
      >
        <img
          src={poster}
          width={width}
          height={height}
          alt=""
          loading={name === 'chair' ? 'eager' : 'lazy'}
          fetchpriority={name === 'chair' ? 'high' : 'auto'}
          decoding="async"
        />
        <video
          ref={video}
          width={width}
          height={height}
          muted
          playsInline
          loop
          preload="none"
          aria-hidden="true"
          tabIndex={-1}
        />
      </AnimationFrame>
      {score !== undefined && <ShotScore video={video} score={score} />}
    </>
  );
}
