import { styled } from '@linaria/react';

export const CoverLayer = styled.div`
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

export const CoverTopRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
`;

export const BadgePill = styled.span`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  padding: 5px 10px;
  border-radius: var(--radius-pill);
  background: var(--dark-media-control, rgba(255, 255, 255, 0.9));
  border: 1px solid rgba(25, 42, 31, 0.08);
  color: var(--dark-ink, #1c2820);
  font-size: var(--text-caption);
  font-weight: 600;
  letter-spacing: -0.01em;
  box-shadow: 0 2px 8px rgba(17, 29, 21, 0.08);
  backdrop-filter: blur(8px);
`;

export const BadgeDot = styled.span`
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dark-lime, #6fa54a);
`;

export const ExpandGhostButton = styled.button`
  width: 32px;
  height: 32px;
  border-radius: var(--radius-pill);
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

export const CenterPlayWrap = styled.div`
  margin: auto;
  display: flex;
  align-items: center;
  justify-content: center;
`;

export const CenterPlayButton = styled.button`
  display: inline-flex;
  align-items: center;
  gap: var(--space-2-5);
  padding: 8px 18px 8px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(20, 30, 24, 0.86);
  color: #f8faf6;
  font: inherit;
  font-size: var(--text-label);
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

export const PlayCircle = styled.span`
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--lime);
  color: #16221a;
  display: grid;
  place-items: center;
  padding-left: 2px;
`;

export const PlaySpinner = styled.span`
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

export const DurationChip = styled.span`
  font-size: var(--text-caption);
  font-weight: 550;
  color: rgba(240, 247, 236, 0.78);
  font-variant-numeric: tabular-nums;
`;

export const CoverBottomSpacer = styled.div`
  height: 10px;
`;
