import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const SpotlightOverlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 40;
  pointer-events: auto;

  &[data-closing='true'] {
    pointer-events: none;
  }
`;

export const SpotlightSvg = styled.svg`
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
`;

export const SpotlightRing = styled.rect`
  fill: none;
  stroke: var(--dark-focus, #8bb452);
  stroke-width: 2.5;
  vector-effect: non-scaling-stroke;
`;

export const SpotlightCard = styled.div`
  position: fixed;
  top: var(--card-top);
  z-index: 41;
  width: min(336px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: 16px 18px;
  border: 1px solid var(--dark-border, #d5e2ce);
  border-radius: var(--radius-panel);
  background: var(--surface);
  box-shadow:
    0 18px 40px rgba(20, 31, 22, 0.2),
    0 2px 8px rgba(20, 31, 22, 0.08);
  display: grid;
  gap: var(--space-3);

  @media ${DESKTOP_MEDIA} {
    max-height: calc(100dvh - var(--card-top) - 16px);
  }

  @media ${MOBILE_MEDIA} {
    left: 16px !important;
    right: 16px;
    top: auto !important;
    bottom: max(16px, env(safe-area-inset-bottom));
    width: auto;
    max-height: calc(100dvh - 65px - max(16px, env(safe-area-inset-bottom)));
  }

  @media ${MOBILE_MEDIA} and (max-height: 400px) {
    padding-block: 10px;
    gap: var(--space-2);
  }
`;

export const StepCopy = styled.span`
  display: block;
  animation: tour-enter 200ms ease-out;
`;

export const SpotlightTitleGroup = styled.div`
  animation: tour-enter 180ms ease-out;
  display: grid;
  gap: var(--space-1);
  min-width: 0;

  h3 {
    margin: 0;
    font-size: var(--text-body);
    font-weight: 700;
    line-height: 1.25;
    color: var(--ink);
    letter-spacing: -0.02em;
  }
`;

export const SpotlightStepBadge = styled.span`
  justify-self: start;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--action-text);
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.3;
`;

export const SpotlightBody = styled.p`
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;

  &:lang(ja) {
    word-break: auto-phrase;
  }
`;

export const ExampleRail = styled.div`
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

  @media ${MOBILE_MEDIA} {
    position: relative;
    top: auto;
    max-height: none;
    gap: var(--space-3);
    margin: 0;
    padding-block: 12px;
  }
`;

export const ExampleHint = styled.aside`
  flex: none;
  padding: 14px 18px 16px;
  border: 1px solid var(--dark-border, #d5e2ce);
  border-radius: var(--radius-panel);
  background: var(--surface);
  box-shadow: 0 14px 38px rgba(20, 31, 22, 0.23);

  @media ${MOBILE_MEDIA} {
    position: sticky;
    z-index: 6;
    top: max(8px, env(safe-area-inset-top));
    margin: 0 auto;
    width: min(460px, calc(100% - 24px));
  }
`;

export const ExampleHeading = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: 8px;

  h3 {
    font-size: var(--text-body);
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

export const ExampleContent = styled.section`
  animation: tour-enter 210ms 35ms ease-out backwards;
  min-height: 0;
  position: relative;
  z-index: 4;
  background: var(--surface);
  padding: 18px 20px 24px;
  border-radius: 14px;
  overflow: auto;
  overscroll-behavior: contain;

  @media ${MOBILE_MEDIA} {
    width: min(460px, calc(100% - 32px));
    margin: 0 auto;
    overflow: visible;

    h2 {
      margin-bottom: 16px;
    }
  }
`;

export const SpotlightFooter = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding-top: 4px;
`;

export const SpotlightPreviewGroup = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
`;

export const SpotlightNavGroup = styled.div`
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  margin-left: auto;
  flex-wrap: wrap;
  justify-content: flex-end;
`;

export const spotlightSecondaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--icon-button-size);
    padding: 8px 12px;
    border: 1px solid var(--dark-border, #d5e0cf);
    border-radius: var(--radius-button);
    background: var(--surface);
    color: var(--ink);
    text-decoration: none;
    font: inherit;
    font-size: var(--text-small);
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

export const SpotlightPrimaryButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--icon-button-size);
  padding: 8px 14px;
  border: 1px solid var(--dark-accent-border, #8eb15b);
  border-radius: var(--radius-button);
  background: var(--dark-lime, #dff0c4);
  color: var(--dark-on-lime, #244016);
  font: inherit;
  font-size: var(--text-small);
  font-weight: 650;
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--dark-lime-hover, #d3e9b0);
      border-color: var(--dark-accent-border, #7ea349);
    }
  }
`;
