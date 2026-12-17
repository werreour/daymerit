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
`;

export const spotlightRing = css`
  fill: none;
  stroke: var(--dark-focus, #8bb452);
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
`;

export const spotlightCard = css`
  position: fixed;
  top: var(--card-top);
  z-index: 41;
  width: min(336px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: 16px 18px;
  border: 1px solid var(--dark-border, #d5e2ce);
  border-radius: 16px;
  background: var(--surface);
  box-shadow:
    0 18px 40px rgba(20, 31, 22, 0.2),
    0 2px 8px rgba(20, 31, 22, 0.08);
  display: grid;
  gap: 12px;

  @media (min-width: 761px) {
    max-height: calc(100dvh - var(--card-top) - 16px);
  }

  @media (max-width: 760px) {
    left: 16px !important;
    right: 16px;
    top: auto !important;
    bottom: max(16px, env(safe-area-inset-bottom));
    width: auto;
    max-height: calc(100dvh - 65px - max(16px, env(safe-area-inset-bottom)));
  }

  @media (max-width: 760px) and (max-height: 400px) {
    padding-block: 10px;
    gap: 8px;
  }
`;

export const stepCopy = css`
  display: block;
  animation: tour-enter 200ms ease-out;
`;

export const spotlightTitleGroup = css`
  animation: tour-enter 180ms ease-out;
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
  background: var(--accent-soft);
  color: var(--dark-positive, #355a23);
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.3;
`;

export const spotlightBody = css`
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;

  &:lang(ja) {
    word-break: auto-phrase;
  }
`;

export const exampleRail = css`
  animation: tour-enter 240ms cubic-bezier(0.22, 1, 0.36, 1);
  display: flex;
  flex-direction: column;
  grid-area: rail;
  z-index: 4;
  align-self: start;
  gap: 18px;
  min-width: 0;
  position: sticky;
  top: 16px;
  max-height: max(410px, calc(100dvh - 132px));
  margin: 32px 0 20px;

  @media (max-width: 760px) {
    position: relative;
    top: auto;
    max-height: none;
    gap: 12px;
    margin: 0;
    padding-block: 12px;
  }
`;

export const exampleHint = css`
  flex: none;
  padding: 14px 18px 16px;
  border: 1px solid var(--dark-border, #d5e2ce);
  border-radius: 16px;
  background: var(--surface);
  box-shadow: 0 14px 38px rgba(20, 31, 22, 0.23);

  @media (max-width: 760px) {
    position: sticky;
    z-index: 6;
    top: max(8px, env(safe-area-inset-top));
    margin: 0 auto;
    width: min(460px, calc(100% - 24px));
  }
`;

export const exampleHeading = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;

  h3 {
    font-size: 16px;
    line-height: 1.5;
  }

  button {
    flex: none;
    gap: 5px;
  }

  svg {
    width: 16px;
    height: 16px;
  }
`;

export const exampleBody = css`
  animation: tour-enter 210ms 35ms ease-out backwards;
  min-height: 0;
  position: relative;
  z-index: 4;
  background: var(--surface);
  padding: 18px 20px 24px;
  border-radius: 14px;
  overflow: auto;
  overscroll-behavior: contain;

  @media (max-width: 760px) {
    width: min(460px, calc(100% - 32px));
    margin: 0 auto;
    overflow: visible;

    h2 {
      margin-bottom: 16px;
    }
  }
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
  flex-wrap: wrap;
  justify-content: flex-end;
`;

export const spotlightSecondaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 42px;
    padding: 8px 12px;
    border: 1px solid var(--dark-border, #d5e0cf);
    border-radius: 9px;
    background: var(--surface);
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
      background: var(--dark-soft, #f3f7ef);
      border-color: var(--dark-focus, #b7caa8);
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
    border: 1px solid var(--dark-accent-border, #8eb15b);
    border-radius: 9px;
    background: var(--dark-lime, #dff0c4);
    color: var(--dark-on-lime, #244016);
    font: inherit;
    font-size: 13px;
    font-weight: 650;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: var(--dark-lime-hover, #d3e9b0);
      border-color: var(--dark-accent-border, #7ea349);
    }
  }
`;
