import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { text } from './copy.js';
import { playButton, videoFrame } from './LandingPage.styles.js';

export function ClipPlayer({
  source,
  poster,
  label,
}: {
  source: string;
  poster: string;
  label: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [enhanced, enhance] = useState(false);
  const [started, start] = useState(false);
  const [ended, end] = useState(false);
  const [failed, fail] = useState(false);
  useLayoutEffect(() => enhance(true), []);
  useEffect(() => {
    const element = video.current;
    return () => element?.pause();
  }, []);
  const play = () => {
    const element = video.current;
    if (!element) {
      return;
    }
    if (ended) {
      element.currentTime = 0;
    }
    element.focus({ preventScroll: true });
    void element.play().catch(() => fail(true));
  };
  const showingOverlay = enhanced && (!started || ended) && !failed;
  return (
    <div class={videoFrame}>
      <video
        ref={video}
        controls={!enhanced || (started && !ended)}
        muted
        playsInline
        preload="none"
        poster={poster}
        aria-label={label}
        tabIndex={showingOverlay ? -1 : 0}
        onPlay={() => {
          start(true);
          end(false);
        }}
        onEnded={() => end(true)}
        onError={() => fail(true)}
      >
        <source src={source} type="video/mp4" />
      </video>
      {showingOverlay && (
        <button class={playButton} type="button" onClick={play}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="m8 5 11 7-11 7Z" />
          </svg>
          {text(ended ? 'Replay demo' : 'Play demo')}
        </button>
      )}
      {failed && (
        <a class={playButton} href={source}>
          {text('Open clip')}
        </a>
      )}
    </div>
  );
}
