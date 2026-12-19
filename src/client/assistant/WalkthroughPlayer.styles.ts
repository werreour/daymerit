import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const PlayerSection = styled.div`
  margin-bottom: 20px;
`;

export const PlayerPlaceholder = styled.div`
  aspect-ratio: 16 / 9;
  border-radius: 14px;
  background: var(--dark-base, #f4f7f0);
  border: 1px dashed var(--dark-border, #d6e0cf);
  display: grid;
  place-items: center;
  color: var(--muted);
  font-size: var(--text-small);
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
  gap: var(--space-2-5);
`;

export const TheaterTopBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  color: #f4f7f1;
  font-size: var(--text-label);
  font-weight: 600;
  padding: 0 2px;
`;

export const TheaterClose = styled.button`
  width: 36px;
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-pill);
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

export const VideoSurface = styled.div`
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

export const Stage = styled.div`
  position: relative;
  aspect-ratio: 16 / 9;
  background: var(--inset-bg);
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
    background: var(--inset-bg);
    cursor: pointer;
  }
`;

export const PosterImage = styled.img`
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

export const FallbackBox = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2-5);
  background: var(--dark-media-panel, rgba(244, 247, 240, 0.94));
  color: var(--ink);
  font-size: var(--text-small);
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

export const FallbackLink = styled.a`
  display: inline-flex;
  align-items: center;
  padding: 9px 14px;
  border-radius: var(--radius-button);
  background: var(--lime);
  color: var(--on-lime);
  font-weight: 650;
`;
