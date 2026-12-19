import {
  chapterBtnActive,
  chapterBtnTheater,
  chapterBtnTheaterActive,
  ChapterButton,
  ChapterFill,
  ChapterIndex,
  chapterIndexActive,
  ChapterLabel,
  Chapters,
  chapterStripTheater,
} from './PlayerChapters.styles.js';
import {
  BadgeDot,
  BadgePill,
  CenterPlayButton,
  CenterPlayWrap,
  CoverBottomSpacer,
  CoverLayer,
  CoverTopRow,
  DurationChip,
  ExpandGhostButton,
  PlayCircle,
  PlaySpinner,
} from './PlayerCover.styles.js';
import {
  PlayerControls,
  controlDeckHidden,
  ControlGroup,
  ControlRow,
  IconButton,
  SpeedButton,
  TimeReadout,
  VolumeCluster,
  VolumeSlider,
} from './PlaybackControls.styles.js';
import {
  ScrubBuffered,
  ScrubProgress,
  ScrubRail,
  ScrubThumb,
  ScrubTick,
  ScrubTooltip,
  scrubTrack,
} from './PlayerScrubber.styles.js';
import { cx } from '@linaria/core';
import type { RefObject } from 'preact';
import { useCallback, useRef, useState } from 'preact/hooks';
import type { ConnectChapter, ConnectVideoMedia } from '../../shared/connect-media.js';
import { t } from '../i18n/register.js';
import {
  CloseIcon,
  FullscreenIcon,
  PauseIcon,
  PlayIcon,
  ReplayIcon,
  TheaterIcon,
  VolumeIcon,
} from './player-icons.js';
import {
  handlePlayerShortcut,
  toggleElementFullscreen,
  useAudioAndSpeed,
  usePlaybackState,
  useTheaterDialog,
  type AudioAndSpeedController,
  type PlaybackStateController,
} from './useWalkthroughPlayer.js';
import { evictVideoBlob } from './video-blob.js';
import {
  FallbackBox,
  fallbackHidden,
  FallbackLink,
  PlayerPlaceholder,
  PlayerSection,
  VideoSurface,
  playerSurfaceTheater,
  posterHidden,
  PosterImage,
  Stage,
  theaterBackdrop,
  TheaterClose,
  theaterInner,
  TheaterTopBar,
} from './WalkthroughPlayer.styles.js';

export interface WalkthroughPlayerProps {
  assistantName: string;
  media: ConnectVideoMedia;
  onSelectStep?: (stepIndex: number) => void;
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function activeChapterIndex(chapters: readonly ConnectChapter[], currentTime: number): number {
  let index = 0;
  for (let i = 0; i < chapters.length; i += 1) {
    const chapter = chapters[i];
    if (chapter && currentTime + 0.08 >= chapter.start) {
      index = i;
    }
  }
  return index;
}

function chapterProgress(
  chapters: readonly ConnectChapter[],
  index: number,
  currentTime: number,
  duration: number,
): number {
  const chapter = chapters[index];
  if (!chapter) {
    return 0;
  }
  const nextStart = chapters[index + 1]?.start ?? duration;
  const span = Math.max(0.1, nextStart - chapter.start);
  if (currentTime <= chapter.start) {
    return 0;
  }
  if (currentTime >= nextStart) {
    return 1;
  }
  return (currentTime - chapter.start) / span;
}

interface ScrubBarProps {
  currentTime: number;
  duration: number;
  buffered: number;
  chapters: readonly ConnectChapter[];
  onSeek: (time: number) => void;
}

function scrubKeyTarget(key: string, currentTime: number, duration: number): number | null {
  if (key === 'ArrowLeft' || key === 'ArrowDown') {
    return Math.max(0, currentTime - 5);
  }
  if (key === 'ArrowRight' || key === 'ArrowUp') {
    return Math.min(duration, currentTime + 5);
  }
  if (key === 'PageDown') {
    return Math.max(0, currentTime - 15);
  }
  if (key === 'PageUp') {
    return Math.min(duration, currentTime + 15);
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return duration;
  }
  return null;
}

function handleScrubKeyDown(
  event: KeyboardEvent,
  currentTime: number,
  duration: number,
  onSeek: (time: number) => void,
) {
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const target = scrubKeyTarget(event.key, currentTime, duration);
  if (target === null) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  onSeek(target);
}

function ScrubBar({ currentTime, duration, buffered, chapters, onSeek }: ScrubBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  const ratioFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return 0;
    }
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const endDrag = (target: HTMLDivElement, pointerId: number) => {
    draggingRef.current = false;
    if (target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;
  const hoverPct =
    hoverTime !== null && duration > 0
      ? Math.min(96, Math.max(4, (hoverTime / duration) * 100))
      : 0;
  const hoverChapter =
    hoverTime !== null ? chapters[activeChapterIndex(chapters, hoverTime)] : undefined;

  return (
    <div
      ref={trackRef}
      class={scrubTrack}
      role="slider"
      tabIndex={0}
      aria-label={t('Seek video')}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`}
      onPointerDown={(event) => {
        draggingRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        onSeek(ratioFromClientX(event.clientX) * duration);
      }}
      onPointerMove={(event) => {
        const nextTime = ratioFromClientX(event.clientX) * duration;
        setHoverTime(nextTime);
        if (draggingRef.current) {
          onSeek(nextTime);
        }
      }}
      onPointerUp={(event) => endDrag(event.currentTarget, event.pointerId)}
      onPointerCancel={(event) => {
        endDrag(event.currentTarget, event.pointerId);
        setHoverTime(null);
      }}
      onPointerLeave={() => {
        if (!draggingRef.current) {
          setHoverTime(null);
        }
      }}
      onKeyDown={(event) => handleScrubKeyDown(event, currentTime, duration, onSeek)}
    >
      {hoverTime !== null && (
        <ScrubTooltip style={{ left: `${hoverPct}%` }}>
          {formatTime(hoverTime)}
          {hoverChapter ? ` · ${t(hoverChapter.label)}` : ''}
        </ScrubTooltip>
      )}
      <ScrubRail>
        <ScrubBuffered style={{ width: `${bufferedPct}%` }} />
        <ScrubProgress style={{ width: `${progressPct}%` }} />
        {chapters.slice(1).map((chapter) => (
          <ScrubTick
            key={chapter.start}
            style={{ left: `${duration > 0 ? (chapter.start / duration) * 100 : 0}%` }}
          />
        ))}
        <ScrubThumb style={{ left: `${progressPct}%` }} />
      </ScrubRail>
    </div>
  );
}

interface ControlDeckProps {
  visible: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  speed: number;
  theater: boolean;
  chapters: readonly ConnectChapter[];
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleMute: () => void;
  onVolumeChange: (next: number) => void;
  onCycleSpeed: () => void;
  onToggleTheater: () => void;
  onFullscreen: () => void;
}

function ControlDeck(props: ControlDeckProps) {
  return (
    <PlayerControls
      class={cx(!props.visible && controlDeckHidden)}
      onClick={(event) => event.stopPropagation()}
    >
      <ScrubBar
        currentTime={props.currentTime}
        duration={props.duration}
        buffered={props.buffered}
        chapters={props.chapters}
        onSeek={props.onSeek}
      />
      <ControlRow>
        <ControlGroup>
          <IconButton
            type="button"
            aria-label={props.playing ? t('Pause video') : t('Play video')}
            onClick={props.onTogglePlay}
          >
            {props.playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
          </IconButton>
          <TimeReadout>
            {formatTime(props.currentTime)} / {formatTime(props.duration)}
          </TimeReadout>
        </ControlGroup>
        <ControlGroup>
          <VolumeCluster>
            <IconButton
              type="button"
              aria-label={
                props.muted || props.volume <= 0.001 ? t('Unmute video') : t('Mute video')
              }
              onClick={props.onToggleMute}
            >
              <VolumeIcon muted={props.muted} volume={props.volume} />
            </IconButton>
            <VolumeSlider
              type="range"
              aria-label={t('Volume')}
              min={0}
              max={1}
              step={0.05}
              value={props.muted ? 0 : props.volume}
              onInput={(event) => {
                props.onVolumeChange(Number(event.currentTarget.value));
              }}
            />
          </VolumeCluster>
          <SpeedButton type="button" aria-label={t('Playback speed')} onClick={props.onCycleSpeed}>
            {`${props.speed}×`}
          </SpeedButton>
          <IconButton
            type="button"
            aria-label={props.theater ? t('Exit theater view') : t('Theater view')}
            onClick={props.onToggleTheater}
          >
            <TheaterIcon expanded={props.theater} />
          </IconButton>
          <IconButton type="button" aria-label={t('Fullscreen')} onClick={props.onFullscreen}>
            <FullscreenIcon />
          </IconButton>
        </ControlGroup>
      </ControlRow>
    </PlayerControls>
  );
}

interface ChapterStripProps {
  chapters: readonly ConnectChapter[];
  activeIndex: number;
  currentTime: number;
  duration: number;
  started: boolean;
  theater: boolean;
  onJump: (chapter: ConnectChapter) => void;
}

function ChapterStrip({
  chapters,
  activeIndex,
  currentTime,
  duration,
  started,
  theater,
  onJump,
}: ChapterStripProps) {
  return (
    <Chapters
      class={cx(theater && chapterStripTheater)}
      role="group"
      aria-label={t('Video chapters')}
    >
      {chapters.map((chapter, index) => {
        const active = started && index === activeIndex;
        const fill = started ? chapterProgress(chapters, index, currentTime, duration) : 0;
        return (
          <ChapterButton
            key={chapter.start}
            type="button"
            aria-current={active ? 'step' : undefined}
            class={cx(
              active && chapterBtnActive,
              theater && chapterBtnTheater,
              theater && active && chapterBtnTheaterActive,
            )}
            onClick={() => onJump(chapter)}
          >
            <ChapterIndex class={cx(active && chapterIndexActive)}>{index + 1}</ChapterIndex>
            <ChapterLabel>{t(chapter.label)}</ChapterLabel>
            {started && fill > 0 && <ChapterFill style={{ width: `${Math.round(fill * 100)}%` }} />}
          </ChapterButton>
        );
      })}
    </Chapters>
  );
}

interface CoverOverlayProps {
  loading: boolean;
  ended: boolean;
  duration: number;
  theater: boolean;
  onPlay: () => void;
  onToggleTheater: () => void;
}

function CoverOverlay({
  loading,
  ended,
  duration,
  theater,
  onPlay,
  onToggleTheater,
}: CoverOverlayProps) {
  const buttonText = loading
    ? t('Loading video…')
    : ended
      ? t('Replay walkthrough')
      : t('Watch walkthrough');
  return (
    <CoverLayer
      onClick={() => {
        if (!loading) {
          onPlay();
        }
      }}
    >
      <CoverTopRow>
        <BadgePill>
          <BadgeDot aria-hidden="true" />
          {t('Video walkthrough')}
        </BadgePill>
        <ExpandGhostButton
          type="button"
          aria-label={theater ? t('Exit theater view') : t('Theater view')}
          onClick={(event) => {
            event.stopPropagation();
            onToggleTheater();
          }}
        >
          <TheaterIcon expanded={theater} />
        </ExpandGhostButton>
      </CoverTopRow>
      <CenterPlayWrap>
        <CenterPlayButton
          type="button"
          disabled={loading}
          aria-busy={loading ? 'true' : undefined}
          onClick={(event) => {
            event.stopPropagation();
            onPlay();
          }}
        >
          <PlayCircle>
            {loading ? (
              <PlaySpinner aria-hidden="true" />
            ) : ended ? (
              <ReplayIcon size={17} />
            ) : (
              <PlayIcon size={16} />
            )}
          </PlayCircle>
          <span>{buttonText}</span>
          <DurationChip>{formatTime(duration)}</DurationChip>
        </CenterPlayButton>
      </CenterPlayWrap>
      <CoverBottomSpacer />
    </CoverLayer>
  );
}

interface PlayerSurfaceProps {
  assistantName: string;
  media: ConnectVideoMedia;
  videoRef: RefObject<HTMLVideoElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  playback: PlaybackStateController;
  audio: AudioAndSpeedController;
  onStageKeyDown: (event: KeyboardEvent) => void;
}

function PlayerVideo({
  media,
  ariaLabel,
  videoRef,
  playback,
}: {
  media: ConnectVideoMedia;
  ariaLabel: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  playback: PlaybackStateController;
}) {
  return (
    <>
      <video
        key={media.source}
        ref={videoRef}
        poster={media.poster}
        playsInline
        preload="none"
        aria-label={ariaLabel}
        onClick={playback.togglePlay}
        onLoadedMetadata={(event) => {
          const loaded = event.currentTarget.duration;
          if (Number.isFinite(loaded) && loaded > 0) {
            playback.patch({ duration: loaded });
          }
        }}
        onTimeUpdate={(event) => playback.patch({ currentTime: event.currentTarget.currentTime })}
        onProgress={(event) => {
          const ranges = event.currentTarget.buffered;
          if (ranges.length > 0) {
            playback.patch({ buffered: ranges.end(ranges.length - 1) });
          }
        }}
        onPlay={() => playback.patch({ playing: true, ended: false })}
        onPause={() => {
          playback.patch({ playing: false });
          playback.setDeckVisible(true);
        }}
        onEnded={() => {
          playback.patch({ playing: false, ended: true });
          playback.setDeckVisible(true);
        }}
        onError={() => {
          if (videoRef.current?.currentSrc) {
            evictVideoBlob(media.source);
            playback.patch({ loading: false, failed: true });
          }
        }}
      />
      <PosterImage
        class={cx(playback.started && !playback.ended && posterHidden)}
        src={media.poster}
        alt=""
        aria-hidden="true"
      />
    </>
  );
}

function PlaybackFallback({ failed, source }: { failed: boolean; source: string }) {
  return (
    <FallbackBox class={cx(!failed && fallbackHidden)} role="status" aria-live="polite">
      {failed && (
        <>
          <span>{t('Could not play the video here.')}</span>
          <FallbackLink href={source} target="_blank" rel="noopener noreferrer">
            {t('Open video')}
          </FallbackLink>
        </>
      )}
    </FallbackBox>
  );
}

function PlayerSurface({
  assistantName,
  media,
  videoRef,
  stageRef,
  playback,
  audio,
  onStageKeyDown,
}: PlayerSurfaceProps) {
  const currentChapter = activeChapterIndex(media.chapters, playback.currentTime);
  const showingCover = (!playback.started || playback.ended) && !playback.failed;
  const ariaLabel = t('{assistant} setup walkthrough', { assistant: assistantName });
  const toggleTheater = () => playback.patch((prev) => ({ ...prev, theater: !prev.theater }));

  return (
    <VideoSurface
      class={cx(playback.theater && playerSurfaceTheater)}
      data-walkthrough-player="true"
    >
      <Stage
        ref={stageRef}
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        onMouseMove={() => {
          if (playback.started && !playback.ended) {
            playback.scheduleHideDeck();
          }
        }}
        onFocusCapture={() => {
          if (playback.started && !playback.ended) {
            playback.setDeckVisible(true);
          }
        }}
        onKeyDown={onStageKeyDown}
      >
        <PlayerVideo media={media} ariaLabel={ariaLabel} videoRef={videoRef} playback={playback} />
        {showingCover && (
          <CoverOverlay
            loading={playback.loading}
            ended={playback.ended}
            duration={playback.duration}
            theater={playback.theater}
            onPlay={() => {
              void playback.startPlayback();
            }}
            onToggleTheater={toggleTheater}
          />
        )}
        {playback.started && !playback.ended && !playback.failed && (
          <ControlDeck
            visible={playback.deckVisible || !playback.playing}
            playing={playback.playing}
            currentTime={playback.currentTime}
            duration={playback.duration}
            buffered={playback.buffered}
            volume={audio.volume}
            muted={audio.muted}
            speed={audio.speed}
            theater={playback.theater}
            chapters={media.chapters}
            onTogglePlay={playback.togglePlay}
            onSeek={playback.seek}
            onToggleMute={audio.toggleMute}
            onVolumeChange={audio.applyVolume}
            onCycleSpeed={audio.cycleSpeed}
            onToggleTheater={toggleTheater}
            onFullscreen={() => toggleElementFullscreen(stageRef.current, videoRef.current)}
          />
        )}
        <PlaybackFallback failed={playback.failed} source={media.source} />
      </Stage>
      <ChapterStrip
        chapters={media.chapters}
        activeIndex={currentChapter}
        currentTime={playback.currentTime}
        duration={playback.duration}
        started={playback.started}
        theater={playback.theater}
        onJump={playback.jumpToChapter}
      />
    </VideoSurface>
  );
}

export function WalkthroughPlayer({ assistantName, media, onSelectStep }: WalkthroughPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const audio = useAudioAndSpeed(videoRef);
  const playback = usePlaybackState(
    media,
    videoRef,
    stageRef,
    audio.syncToElement,
    audio.markMuted,
    onSelectStep,
  );
  const { patch } = playback;
  const closeTheater = useCallback(() => patch({ theater: false }), [patch]);
  useTheaterDialog(playback.theater, dialogRef, stageRef, closeTheater);

  const handleStageKeyDown = useCallback(
    (event: KeyboardEvent) => {
      handlePlayerShortcut(event, playback, audio, stageRef.current, videoRef.current);
    },
    [audio, playback],
  );

  const surface = (
    <PlayerSurface
      assistantName={assistantName}
      media={media}
      videoRef={videoRef}
      stageRef={stageRef}
      playback={playback}
      audio={audio}
      onStageKeyDown={handleStageKeyDown}
    />
  );

  const label = t('{assistant} setup walkthrough', { assistant: assistantName });
  return (
    <PlayerSection>
      {playback.theater && <PlayerPlaceholder>{t('Playing in theater view')}</PlayerPlaceholder>}
      <div
        ref={dialogRef}
        class={playback.theater ? theaterBackdrop : undefined}
        role={playback.theater ? 'dialog' : undefined}
        aria-modal={playback.theater ? 'true' : undefined}
        aria-label={playback.theater ? label : undefined}
        onClick={
          playback.theater
            ? (event) => {
                if (event.target === event.currentTarget) {
                  closeTheater();
                }
              }
            : undefined
        }
      >
        <div class={playback.theater ? theaterInner : undefined}>
          {playback.theater && (
            <TheaterTopBar>
              <span>{label}</span>
              <TheaterClose
                type="button"
                aria-label={t('Exit theater view')}
                onClick={closeTheater}
              >
                <CloseIcon />
              </TheaterClose>
            </TheaterTopBar>
          )}
          {surface}
        </div>
      </div>
    </PlayerSection>
  );
}
