import type { RefObject } from 'preact';
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ConnectChapter, ConnectVideoMedia } from '../../shared/connect-media.js';
import {
  evictVideoBlob,
  getCachedVideoBlob,
  loadVideoBlob,
  releaseVideoBlob,
  retainVideoBlob,
} from './video-blob.js';

const INITIAL_VOLUME = 0.1;
const SPEEDS = [1, 1.25, 1.5] as const;
const HIDE_CONTROLS_MS = 2200;
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type WebKitVideoElement = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

export interface PlaybackSnapshot {
  loading: boolean;
  started: boolean;
  playing: boolean;
  ended: boolean;
  failed: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  theater: boolean;
}

function waitForMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.error) {
    return Promise.reject(Error('Video element is in error state'));
  }
  if (video.readyState >= 1) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onError);
    };
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(Error('Video metadata failed to load'));
    };
    video.addEventListener('loadedmetadata', onLoaded, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

function isErrorName(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name;
}

async function playWithMutedFallback(
  video: HTMLVideoElement,
  isCurrent: () => boolean,
  onMutedFallback: () => void,
): Promise<boolean> {
  if (!isCurrent()) {
    return true;
  }
  try {
    await video.play();
    return true;
  } catch (error) {
    if (!isCurrent() || isErrorName(error, 'AbortError')) {
      return true;
    }
    if (video.muted) {
      return false;
    }
  }
  video.muted = true;
  onMutedFallback();
  try {
    await video.play();
    return true;
  } catch (error) {
    return !isCurrent() || isErrorName(error, 'AbortError');
  }
}

function trapDialogTab(dialog: HTMLElement, event: KeyboardEvent) {
  const focusables = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (node) => node.offsetParent !== null,
  );
  if (!focusables.length) {
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !dialog.contains(active))) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault();
    first?.focus();
  }
}

export function useTheaterDialog(
  theater: boolean,
  dialogRef: RefObject<HTMLDivElement | null>,
  stageRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  const openerRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!theater) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      stageRef.current?.focus({ preventScroll: true });
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        trapDialogTab(dialogRef.current, event);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (openerRef.current?.isConnected) {
        openerRef.current.focus({ preventScroll: true });
      }
      openerRef.current = null;
    };
  }, [dialogRef, onClose, stageRef, theater]);
}

export function useAudioAndSpeed(videoRef: RefObject<HTMLVideoElement | null>) {
  const [volume, setVolume] = useState(INITIAL_VOLUME);
  const [muted, setMuted] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(0);
  const speed = SPEEDS[speedIndex] ?? 1;
  const settingsRef = useRef({ volume: INITIAL_VOLUME, muted: false, speed: 1 });
  settingsRef.current = { volume, muted, speed };

  const syncToElement = useCallback((element: HTMLVideoElement | null) => {
    if (!element) {
      return;
    }
    element.volume = settingsRef.current.volume;
    element.muted = settingsRef.current.muted;
    element.playbackRate = settingsRef.current.speed;
  }, []);

  const markMuted = useCallback(() => {
    setMuted(true);
    settingsRef.current = { ...settingsRef.current, muted: true };
  }, []);

  const applyVolume = useCallback(
    (nextVolume: number) => {
      const clamped = Math.min(1, Math.max(0, nextVolume));
      const nextMuted = clamped <= 0.001;
      setVolume(clamped);
      setMuted(nextMuted);
      if (videoRef.current) {
        videoRef.current.volume = clamped;
        videoRef.current.muted = nextMuted;
      }
    },
    [videoRef],
  );

  const toggleMute = useCallback(() => {
    const nextMuted = !(muted || volume <= 0.001);
    const nextVolume = !nextMuted && volume <= 0.001 ? INITIAL_VOLUME : volume;
    setMuted(nextMuted);
    setVolume(nextVolume);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
      videoRef.current.volume = nextVolume;
    }
  }, [muted, videoRef, volume]);

  const cycleSpeed = useCallback(() => {
    const nextIndex = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(nextIndex);
    if (videoRef.current) {
      videoRef.current.playbackRate = SPEEDS[nextIndex] ?? 1;
    }
  }, [speedIndex, videoRef]);

  return { volume, muted, speed, syncToElement, markMuted, applyVolume, toggleMute, cycleSpeed };
}

export type AudioAndSpeedController = ReturnType<typeof useAudioAndSpeed>;

function useDeckVisibility(
  videoRef: RefObject<HTMLVideoElement | null>,
  stageRef: RefObject<HTMLDivElement | null>,
) {
  const hideTimerRef = useRef<number | undefined>(undefined);
  const [deckVisible, setDeckVisible] = useState(true);

  const cancelHideDeck = useCallback(() => {
    window.clearTimeout(hideTimerRef.current);
  }, []);

  const scheduleHideDeck = useCallback(() => {
    window.clearTimeout(hideTimerRef.current);
    setDeckVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      const focusInside =
        stageRef.current?.contains(document.activeElement) &&
        document.activeElement !== stageRef.current;
      if (videoRef.current && !videoRef.current.paused && !focusInside) {
        setDeckVisible(false);
      }
    }, HIDE_CONTROLS_MS);
  }, [stageRef, videoRef]);

  return { deckVisible, setDeckVisible, scheduleHideDeck, cancelHideDeck };
}

function initialSnapshot(duration: number): PlaybackSnapshot {
  return {
    loading: false,
    started: false,
    playing: false,
    ended: false,
    failed: false,
    currentTime: 0,
    duration,
    buffered: 0,
    theater: false,
  };
}

async function attachBlobToVideo(
  source: string,
  video: HTMLVideoElement,
  isCurrent: () => boolean,
  onLoading: () => void,
): Promise<string | null> {
  if (video.error) {
    evictVideoBlob(source);
  }
  let objectUrl = getCachedVideoBlob(source);
  if (!objectUrl) {
    onLoading();
    objectUrl = await loadVideoBlob(source);
  }
  if (!isCurrent()) {
    return null;
  }
  if (video.getAttribute('src') !== objectUrl || video.error) {
    video.src = objectUrl;
    video.load();
  }
  try {
    await waitForMetadata(video);
  } catch (error) {
    if (isCurrent()) {
      evictVideoBlob(source);
    }
    throw error;
  }
  return isCurrent() ? objectUrl : null;
}

async function runBlobPlayback(params: {
  source: string;
  video: HTMLVideoElement;
  stage: HTMLDivElement | null;
  seekTo: number | undefined;
  ended: boolean;
  isCurrent: () => boolean;
  syncToElement: (element: HTMLVideoElement | null) => void;
  markMuted: () => void;
  scheduleHideDeck: () => void;
  patch: (update: Partial<PlaybackSnapshot>) => void;
}) {
  try {
    const attached = await attachBlobToVideo(params.source, params.video, params.isCurrent, () => {
      params.patch({ loading: true, failed: false });
    });
    if (!attached) {
      return;
    }
  } catch {
    if (params.isCurrent()) {
      params.patch({ loading: false, failed: true });
    }
    return;
  }
  if (!params.isCurrent()) {
    return;
  }
  const nextTime =
    typeof params.seekTo === 'number' ? params.seekTo : params.ended ? 0 : params.video.currentTime;
  if (typeof params.seekTo === 'number' || params.ended) {
    params.video.currentTime = nextTime;
  }
  params.syncToElement(params.video);
  const focusWasInStage = Boolean(params.stage?.contains(document.activeElement));
  params.patch({
    loading: false,
    failed: false,
    started: true,
    ended: false,
    currentTime: nextTime,
  });
  if (focusWasInStage) {
    params.stage?.focus({ preventScroll: true });
  }
  params.scheduleHideDeck();
  const started = await playWithMutedFallback(params.video, params.isCurrent, params.markMuted);
  if (!started && params.isCurrent()) {
    params.patch({ failed: true });
  }
}

function stopAndClearVideo(
  video: HTMLVideoElement | null,
  stage: HTMLDivElement | null,
  syncToElement: (element: HTMLVideoElement | null) => void,
) {
  if (stage && document.fullscreenElement === stage) {
    void document.exitFullscreen().catch(() => {});
  }
  if (!video) {
    return;
  }
  video.pause();
  video.removeAttribute('src');
  video.load();
  syncToElement(video);
}

function useMediaReset(params: {
  media: ConnectVideoMedia;
  videoRef: RefObject<HTMLVideoElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  generationRef: { current: number };
  cancelHideDeck: () => void;
  setDeckVisible: (visible: boolean) => void;
  setState: (snapshot: PlaybackSnapshot) => void;
  syncToElement: (element: HTMLVideoElement | null) => void;
}) {
  const {
    media,
    videoRef,
    stageRef,
    generationRef,
    cancelHideDeck,
    setDeckVisible,
    setState,
    syncToElement,
  } = params;
  useLayoutEffect(() => {
    const video = videoRef.current;
    const stage = stageRef.current;
    retainVideoBlob(media.source);
    generationRef.current += 1;
    cancelHideDeck();
    setState(initialSnapshot(media.duration));
    setDeckVisible(true);
    stopAndClearVideo(video, stage, syncToElement);
    return () => {
      generationRef.current += 1;
      cancelHideDeck();
      stopAndClearVideo(video, stage, syncToElement);
      releaseVideoBlob(media.source);
    };
  }, [
    cancelHideDeck,
    generationRef,
    media.duration,
    media.source,
    setDeckVisible,
    setState,
    stageRef,
    syncToElement,
    videoRef,
  ]);
}

function usePlaybackStart(params: {
  source: string;
  ended: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  generationRef: { current: number };
  syncToElement: (element: HTMLVideoElement | null) => void;
  markMuted: () => void;
  scheduleHideDeck: () => void;
  patch: (
    update: Partial<PlaybackSnapshot> | ((prev: PlaybackSnapshot) => PlaybackSnapshot),
  ) => void;
}) {
  const {
    source,
    ended,
    videoRef,
    stageRef,
    generationRef,
    syncToElement,
    markMuted,
    scheduleHideDeck,
    patch,
  } = params;
  return useCallback(
    async (seekTo?: number) => {
      const video = videoRef.current;
      if (!video) {
        return;
      }
      const runId = ++generationRef.current;
      await runBlobPlayback({
        source,
        video,
        stage: stageRef.current,
        seekTo,
        ended,
        isCurrent: () => runId === generationRef.current,
        syncToElement,
        markMuted,
        scheduleHideDeck,
        patch,
      });
    },
    [
      ended,
      generationRef,
      markMuted,
      patch,
      scheduleHideDeck,
      source,
      stageRef,
      syncToElement,
      videoRef,
    ],
  );
}

export function usePlaybackState(
  media: ConnectVideoMedia,
  videoRef: RefObject<HTMLVideoElement | null>,
  stageRef: RefObject<HTMLDivElement | null>,
  syncToElement: (element: HTMLVideoElement | null) => void,
  markMuted: () => void,
  onSelectStep?: (stepIndex: number) => void,
) {
  const { deckVisible, setDeckVisible, scheduleHideDeck, cancelHideDeck } = useDeckVisibility(
    videoRef,
    stageRef,
  );
  const generationRef = useRef(0);
  const [state, setState] = useState<PlaybackSnapshot>(() => initialSnapshot(media.duration));
  const patch = useCallback(
    (update: Partial<PlaybackSnapshot> | ((prev: PlaybackSnapshot) => PlaybackSnapshot)) => {
      setState((prev) => (typeof update === 'function' ? update(prev) : { ...prev, ...update }));
    },
    [],
  );

  useMediaReset({
    media,
    videoRef,
    stageRef,
    generationRef,
    cancelHideDeck,
    setDeckVisible,
    setState,
    syncToElement,
  });

  const startPlayback = usePlaybackStart({
    source: media.source,
    ended: state.ended,
    videoRef,
    stageRef,
    generationRef,
    syncToElement,
    markMuted,
    scheduleHideDeck,
    patch,
  });

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !state.started || state.ended || video.paused) {
      void startPlayback();
      return;
    }
    generationRef.current += 1;
    video.pause();
    setDeckVisible(true);
  }, [setDeckVisible, startPlayback, state.ended, state.started, videoRef]);

  const seek = useCallback(
    (nextTime: number) => {
      const clamped = Math.min(state.duration, Math.max(0, nextTime));
      patch({ currentTime: clamped });
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      scheduleHideDeck();
    },
    [patch, scheduleHideDeck, state.duration, videoRef],
  );

  const jumpToChapter = useCallback(
    (chapter: ConnectChapter) => {
      onSelectStep?.(chapter.stepIndex);
      void startPlayback(chapter.start);
    },
    [onSelectStep, startPlayback],
  );

  return {
    ...state,
    deckVisible,
    patch,
    setDeckVisible,
    scheduleHideDeck,
    startPlayback,
    togglePlay,
    seek,
    jumpToChapter,
  };
}

export type PlaybackStateController = ReturnType<typeof usePlaybackState>;

export function toggleElementFullscreen(
  element: HTMLDivElement | null,
  video: WebKitVideoElement | null,
) {
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
    return;
  }
  if (element && typeof element.requestFullscreen === 'function') {
    void element.requestFullscreen().catch(() => {});
    return;
  }
  if (video && typeof video.webkitEnterFullscreen === 'function') {
    video.webkitEnterFullscreen();
  }
}

export function handlePlayerShortcut(
  event: KeyboardEvent,
  playback: PlaybackStateController,
  audio: AudioAndSpeedController,
  stage: HTMLDivElement | null,
  video: HTMLVideoElement | null,
) {
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const target = event.target instanceof Element ? event.target : null;
  const inInteractiveControl = Boolean(target?.closest('button, a, input, [role="slider"]'));
  const inRangeControl = Boolean(target?.closest('input, [role="slider"]'));
  if ((event.key === ' ' && !inInteractiveControl) || event.key === 'k' || event.key === 'K') {
    event.preventDefault();
    playback.togglePlay();
  } else if (event.key === 'ArrowLeft' && !inRangeControl && playback.started && !playback.ended) {
    event.preventDefault();
    playback.seek(playback.currentTime - 5);
  } else if (event.key === 'ArrowRight' && !inRangeControl && playback.started && !playback.ended) {
    event.preventDefault();
    playback.seek(playback.currentTime + 5);
  } else if (event.key === 'm' || event.key === 'M') {
    event.preventDefault();
    audio.toggleMute();
  } else if (event.key === 't' || event.key === 'T') {
    event.preventDefault();
    playback.patch((prev) => ({ ...prev, theater: !prev.theater }));
  } else if (event.key === 'f' || event.key === 'F') {
    event.preventDefault();
    toggleElementFullscreen(stage, video);
  }
}
