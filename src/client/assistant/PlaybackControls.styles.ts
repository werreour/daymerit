import { styled } from '@linaria/react';
import { css } from '@linaria/core';

export const PlayerControls = styled.div`
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  padding: 9px 11px 8px;
  border-radius: var(--radius-card);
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

export const ControlRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
`;

export const ControlGroup = styled.div`
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
`;

export const IconButton = styled.button`
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: var(--radius-small);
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

export const TimeReadout = styled.span`
  font-size: var(--text-caption);
  color: rgba(244, 247, 241, 0.85);
  font-variant-numeric: tabular-nums;
  padding: 0 4px;
  white-space: nowrap;
`;

export const VolumeCluster = styled.div`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
`;

export const VolumeSlider = styled.input`
  width: 58px;
  accent-color: var(--lime);
  cursor: pointer;
  height: 4px;

  @media (max-width: 480px) {
    display: none;
  }
`;

export const SpeedButton = styled.button`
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
