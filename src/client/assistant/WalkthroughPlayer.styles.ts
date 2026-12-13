import { css } from '@linaria/core';

export const playerSection = css`
  margin-bottom: 20px;
`;

export const playerPlaceholder = css`
  aspect-ratio: 16 / 9;
  border-radius: 14px;
  background: var(--dark-base, #f4f7f0);
  border: 1px dashed var(--dark-border, #d6e0cf);
  display: grid;
  place-items: center;
  color: var(--muted);
  font-size: 13px;
`;

export const theaterBackdrop = css`
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(16, 24, 20, 0.72);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  padding: 24px;
  animation: fadeBackdrop 180ms ease-out;

  @keyframes fadeBackdrop {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (max-width: 600px) {
    padding: 12px;
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

export const theaterInner = css`
  width: min(1080px, calc((92dvh - 120px) * 16 / 9), 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
`;

export const theaterTopBar = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: #f4f7f1;
  font-size: 14px;
  font-weight: 600;
  padding: 0 2px;
`;

export const theaterClose = css`
  width: 36px;
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: background 140ms ease;

  &:hover {
    background: rgba(255, 255, 255, 0.2);
  }
`;

export const playerSurface = css`
  border-radius: 15px;
  border: 1px solid var(--dark-line, #dbe4d5);
  background: var(--dark-base, #f7faf4);
  overflow: hidden;
  box-shadow:
    0 1px 2px rgba(23, 40, 29, 0.05),
    0 10px 26px rgba(23, 40, 29, 0.07);
`;

export const playerSurfaceTheater = css`
  border-color: rgba(255, 255, 255, 0.16);
  background: #101713;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
`;

export const stage = css`
  position: relative;
  aspect-ratio: 16 / 9;
  background: var(--dark-base, #f5f7f2);
  overflow: hidden;
  outline: none;

  &:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }

  video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: var(--dark-base, #f5f7f2);
    cursor: pointer;
  }
`;

export const posterImage = css`
  filter: var(--guide-poster-filter, none);
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  transition:
    opacity 220ms ease,
    transform 360ms cubic-bezier(0.22, 1, 0.36, 1);

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const posterHidden = css`
  opacity: 0;
`;

export const coverOverlay = css`
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 12px;
  background:
    radial-gradient(circle at 50% 52%, rgba(20, 31, 24, 0.08) 0%, rgba(20, 31, 24, 0) 56%),
    linear-gradient(
      180deg,
      rgba(20, 31, 24, 0.02) 0%,
      rgba(20, 31, 24, 0) 42%,
      rgba(20, 31, 24, 0.08) 100%
    );
  cursor: pointer;
`;

export const coverTopRow = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`;

export const badgePill = css`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--dark-media-control, rgba(255, 255, 255, 0.9));
  border: 1px solid rgba(25, 42, 31, 0.08);
  color: var(--dark-ink, #1c2820);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
  box-shadow: 0 2px 8px rgba(17, 29, 21, 0.08);
  backdrop-filter: blur(8px);
`;

export const badgeDot = css`
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dark-lime, #6fa54a);
`;

export const expandGhostBtn = css`
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: 1px solid rgba(25, 42, 31, 0.1);
  background: var(--dark-media-control, rgba(255, 255, 255, 0.9));
  color: var(--dark-ink, #1c2820);
  display: grid;
  place-items: center;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(17, 29, 21, 0.08);
  backdrop-filter: blur(8px);
  transition:
    transform 140ms ease,
    background 140ms ease;

  &:hover {
    background: var(--surface);
    transform: scale(1.04);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
    &:hover {
      transform: none;
    }
  }
`;

export const centerPlayWrap = css`
  margin: auto;
  display: flex;
  align-items: center;
  justify-content: center;
`;

export const centerPlayButton = css`
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 18px 8px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(20, 30, 24, 0.86);
  color: #f8faf6;
  font: inherit;
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.01em;
  cursor: pointer;
  box-shadow:
    0 10px 28px rgba(13, 24, 17, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(10px);
  transition:
    transform 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background 160ms ease,
    box-shadow 160ms ease;

  &:hover {
    background: rgba(20, 30, 24, 0.95);
    transform: scale(1.03);
    box-shadow: 0 14px 34px rgba(13, 24, 17, 0.34);
  }

  &:active {
    transform: scale(0.98);
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
    &:hover,
    &:active {
      transform: none;
    }
  }
`;

export const playCircle = css`
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--lime);
  color: #16221a;
  display: grid;
  place-items: center;
  padding-left: 2px;
`;

export const playSpinner = css`
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid rgba(22, 34, 26, 0.24);
  border-top-color: #16221a;
  margin-left: -2px;
  animation: spinWalkthrough 700ms linear infinite;

  @keyframes spinWalkthrough {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

export const durationChip = css`
  font-size: 12px;
  font-weight: 550;
  color: rgba(240, 247, 236, 0.78);
  font-variant-numeric: tabular-nums;
`;

export const coverBottomSpacer = css`
  height: 10px;
`;

export const controlDeck = css`
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  padding: 9px 11px 8px;
  border-radius: 12px;
  background: rgba(18, 27, 22, 0.84);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #f4f7f1;
  backdrop-filter: blur(12px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.26);
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition:
    opacity 180ms ease,
    transform 180ms ease;

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const controlDeckHidden = css`
  opacity: 0;
  transform: translateY(4px);
  pointer-events: none;
`;

export const scrubTrack = css`
  position: relative;
  height: 16px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
`;

export const scrubRail = css`
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  overflow: visible;
  transition: height 120ms ease;

  .${scrubTrack}:hover & {
    height: 6px;
  }
`;

export const scrubBuffered = css`
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.28);
`;

export const scrubProgress = css`
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 999px;
  background: var(--lime);
`;

export const scrubThumb = css`
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
  transform: translate(-50%, -50%) scale(0.85);
  transition: transform 120ms ease;

  .${scrubTrack}:hover & {
    transform: translate(-50%, -50%) scale(1.1);
  }
`;

export const scrubTick = css`
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 2px;
  background: rgba(18, 27, 22, 0.9);
  pointer-events: none;
`;

export const scrubTooltip = css`
  position: absolute;
  bottom: 20px;
  transform: translateX(-50%);
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(14, 21, 17, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #f4f7f1;
  font-size: 11px;
  font-weight: 550;
  white-space: nowrap;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
`;

export const controlRow = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
`;

export const controlGroup = css`
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
`;

export const iconBtn = css`
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #f4f7f1;
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: background 120ms ease;

  &:hover {
    background: rgba(255, 255, 255, 0.14);
  }

  &:focus-visible {
    outline: 2px solid var(--lime);
    outline-offset: 1px;
  }
`;

export const timeReadout = css`
  font-size: 12px;
  color: rgba(244, 247, 241, 0.85);
  font-variant-numeric: tabular-nums;
  padding: 0 4px;
  white-space: nowrap;
`;

export const volumeCluster = css`
  display: inline-flex;
  align-items: center;
  gap: 4px;
`;

export const volumeSlider = css`
  width: 58px;
  accent-color: var(--lime);
  cursor: pointer;
  height: 4px;

  @media (max-width: 480px) {
    display: none;
  }
`;

export const speedBtn = css`
  min-width: 40px;
  height: 28px;
  padding: 0 7px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4f7f1;
  font: inherit;
  font-size: 11px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background 120ms ease;

  &:hover {
    background: rgba(255, 255, 255, 0.18);
  }
`;

export const chapterStrip = css`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 6px;
  padding: 8px;
  background: var(--dark-base, #f4f7f0);
  border-top: 1px solid var(--dark-line, #e3ebdd);

  @media (max-width: 520px) {
    grid-auto-flow: row;
    grid-template-columns: repeat(2, minmax(0, 1fr));

    & > :last-child:nth-child(odd) {
      grid-column: 1 / -1;
    }
  }
`;

export const chapterStripTheater = css`
  background: #17211b;
  border-top-color: rgba(255, 255, 255, 0.1);
`;

export const chapterBtn = css`
  position: relative;
  overflow: hidden;
  border: 1px solid var(--dark-line, #dde6d6);
  border-radius: 9px;
  background: var(--surface);
  color: var(--muted);
  padding: 7px 9px;
  text-align: left;
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  transition:
    border-color 140ms ease,
    color 140ms ease,
    background 140ms ease;

  &:hover {
    border-color: var(--accent-border);
    color: var(--ink);
  }
`;

export const chapterBtnActive = css`
  border-color: var(--dark-lime, #9bc37d);
  background: var(--dark-accent-soft, #f2f8ea);
  color: var(--ink);
`;

export const chapterBtnTheater = css`
  border-color: rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(244, 247, 241, 0.72);

  &:hover {
    border-color: rgba(207, 232, 169, 0.45);
    color: #fff;
  }
`;

export const chapterBtnTheaterActive = css`
  border-color: rgba(207, 232, 169, 0.75);
  background: rgba(207, 232, 169, 0.16);
  color: #fff;
`;

export const chapterIndex = css`
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--dark-soft, #edf3e6);
  color: var(--dark-positive, #4f6942);
  font-size: 11px;
  font-weight: 700;
  display: grid;
  place-items: center;
`;

export const chapterIndexActive = css`
  background: var(--lime);
  color: var(--on-lime);
`;

export const chapterLabel = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

export const chapterFill = css`
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  background: var(--dark-lime, #7fb357);
  pointer-events: none;
`;

export const fallbackBox = css`
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: var(--dark-media-panel, rgba(244, 247, 240, 0.94));
  color: var(--ink);
  font-size: 13px;
  padding: 16px;
  text-align: center;
`;

export const fallbackHidden = css`
  inset: auto;
  width: 0;
  height: 0;
  padding: 0;
  overflow: hidden;
  background: transparent;
  pointer-events: none;
`;

export const fallbackLink = css`
  display: inline-flex;
  align-items: center;
  padding: 9px 14px;
  border-radius: 9px;
  background: var(--lime);
  color: var(--on-lime);
  font-weight: 650;
`;
