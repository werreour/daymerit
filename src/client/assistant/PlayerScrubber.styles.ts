import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const scrubTrack = css`
  position: relative;
  height: 16px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
`;

export const ScrubRail = styled.div`
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.22);
  overflow: visible;
  transition: height 120ms ease;

  .${scrubTrack}:hover & {
    height: 6px;
  }
`;

export const ScrubBuffered = styled.div`
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.28);
`;

export const ScrubProgress = styled.div`
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: var(--radius-pill);
  background: var(--lime);
`;

export const ScrubThumb = styled.span`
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

export const ScrubTick = styled.span`
  position: absolute;
  top: -1px;
  bottom: -1px;
  width: 2px;
  background: rgba(18, 27, 22, 0.9);
  pointer-events: none;
`;

export const ScrubTooltip = styled.span`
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
