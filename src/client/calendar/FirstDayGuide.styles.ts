import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const spotlightTarget = css`
  && {
    z-index: 4;
    background: var(--accent-soft);
    color: var(--dark-positive, #2b4e1c);
    border-radius: 9px;
    box-shadow:
      0 0 0 2px var(--dark-positive, #7fa44a),
      0 0 0 5px rgba(181, 215, 129, 0.36);
    animation: firstDaySpotlight 1.9s ease-in-out infinite;
  }

  /* Only the final replay control is interactive above the tour mask. */
  &#first-day-replay {
    position: relative;
    z-index: 41;
  }

  @keyframes firstDaySpotlight {
    0%,
    100% {
      box-shadow:
        0 0 0 2px var(--dark-positive, #7fa44a),
        0 0 0 5px rgba(181, 215, 129, 0.34);
    }
    50% {
      box-shadow:
        0 0 0 2.5px var(--dark-focus, #6f9838),
        0 0 0 8px rgba(181, 215, 129, 0.22);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    && {
      animation: none;
    }
  }
`;

export const guideAside = css`
  animation: tour-enter 190ms ease-out;

  /* The return transition already moves the entire calendar, including this menu. */
  :root:active-view-transition & {
    animation-duration: 0s;
  }

  width: min(var(--widget-width), calc(100% - 48px));
  margin: 0 auto 48px;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  display: grid;
  gap: 18px;
  min-width: 0;

  @media (min-width: 761px) {
    grid-area: rail;
    align-self: start;
    width: 100%;
    margin: 99px 0 24px;
    padding: 12px 20px 24px 28px;
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  @media (max-width: 350px) {
    width: calc(100% - 36px);
    padding: 16px;
  }
`;

export const headerRow = css`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
`;

export const headerCopy = css`
  display: grid;
  gap: 6px;
  min-width: 0;
`;

export const eyebrow = css`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  justify-self: start;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--dark-positive, #355a23);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.2;
`;

export const title = css`
  margin: 0;
  font-size: 22px;
  font-weight: 750;
  line-height: 1.18;
  letter-spacing: -0.035em;
  color: var(--ink);
  text-wrap: balance;
`;

export const intro = css`
  &:lang(ja) {
    word-break: auto-phrase;
  }

  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;
`;

export const dismissButton = css`
  && {
    flex: none;
    width: 42px;
    height: 42px;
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

export const section = css`
  display: grid;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
`;

export const sectionLabel = css`
  margin: 0;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--muted);
  letter-spacing: 0.01em;
`;

export const connectorList = css`
  display: grid;
  gap: 8px;
`;

export const connectorButton = css`
  && {
    width: 100%;
    min-height: 44px;
    padding: 10px 12px;
    border: 1px solid var(--dark-border, #d7e2d1);
    border-radius: 11px;
    background: var(--dark-paper, #f8fbf5);
    color: var(--ink);
    font: inherit;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: var(--dark-soft, #eef5e6);
      border-color: var(--dark-focus, #b8cca9);
    }
  }
`;

export const connectorButtonCopy = css`
  display: grid;
  gap: 2px;
  min-width: 0;

  strong {
    font-size: 13.5px;
    font-weight: 650;
    color: var(--ink);
    line-height: 1.25;
  }

  small {
    font-size: 12px;
    color: var(--muted);
    line-height: 1.3;
  }
`;

export const highlightTabs = css`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`;

export const highlightChip = css`
  && {
    min-height: 36px;
    padding: 6px 11px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      border-color: var(--dark-focus, #b7cbab);
      color: var(--ink);
    }
  }
`;

export const highlightChipActive = css`
  && {
    border-color: var(--dark-accent-border, #88ae55);
    background: var(--accent-soft);
    color: var(--dark-positive, #2b4e1c);
  }
`;

export const highlightCard = css`
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--dark-line, #e1e8dc);
  border-radius: 12px;
  background: var(--dark-paper, #fafbf8);

  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--ink);
    text-wrap: pretty;
    word-break: auto-phrase;
  }
`;

export const highlightActions = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`;

export const previewLink = css`
  && {
    display: inline-flex;
    align-items: center;
    min-height: 34px;
    padding: 5px 11px;
    border: 1px solid var(--dark-border, #d5e0cf);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: var(--dark-soft, #eef5e6);
      border-color: var(--dark-focus, #b7cbab);
    }
  }
`;
