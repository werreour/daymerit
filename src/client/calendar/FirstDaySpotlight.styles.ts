import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const spotlightOverlay = css`
  position: fixed;
  inset: 0;
  z-index: 40;
  pointer-events: auto;

  &[data-closing='true'] {
    pointer-events: none;
  }
`;

export const spotlightSvg = css`
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  cursor: pointer;
`;

export const spotlightRing = css`
  fill: none;
  stroke: #8bb452;
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
`;

export const spotlightCard = css`
  position: fixed;
  z-index: 41;
  width: min(336px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: 16px 18px;
  border: 1px solid #d5e2ce;
  border-radius: 16px;
  background: #fff;
  box-shadow:
    0 18px 40px rgba(20, 31, 22, 0.2),
    0 2px 8px rgba(20, 31, 22, 0.08);
  display: grid;
  gap: 12px;

  @media (max-width: 760px) {
    left: 16px !important;
    right: 16px;
    top: auto !important;
    bottom: max(16px, env(safe-area-inset-bottom));
    width: auto;
  }
`;

export const spotlightHeader = css`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
`;

export const spotlightTitleGroup = css`
  display: grid;
  gap: 4px;
  min-width: 0;

  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink);
    letter-spacing: -0.02em;
  }
`;

export const spotlightStepBadge = css`
  justify-self: start;
  padding: 2px 8px;
  border-radius: 999px;
  background: #edf6df;
  color: #355a23;
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.3;
`;

export const spotlightClose = css`
  && {
    flex: none;
    width: 40px;
    height: 40px;
    margin: -6px -8px 0 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 26px;
    line-height: 1;
    display: grid;
    place-items: center;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: var(--paper);
      color: var(--ink);
    }
  }
`;

export const spotlightBody = css`
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;
`;

export const spotlightFooter = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
`;

export const spotlightPreviewGroup = css`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`;

export const spotlightNavGroup = css`
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
`;

export const spotlightSecondaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 42px;
    padding: 8px 12px;
    border: 1px solid #d5e0cf;
    border-radius: 9px;
    background: #fff;
    color: var(--ink);
    text-decoration: none;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: #f3f7ef;
      border-color: #b7caa8;
    }
  }
`;

export const spotlightPrimaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 42px;
    padding: 8px 14px;
    border: 1px solid #8eb15b;
    border-radius: 9px;
    background: #dff0c4;
    color: #244016;
    font: inherit;
    font-size: 13px;
    font-weight: 650;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: #d3e9b0;
      border-color: #7ea349;
    }
  }
`;
