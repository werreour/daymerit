import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const spotlightTarget = css`
  && {
    z-index: 4;
    background: #edf6df;
    color: #2b4e1c;
    border-radius: 9px;
    box-shadow:
      0 0 0 2px #7fa44a,
      0 0 0 5px rgba(181, 215, 129, 0.36);
    animation: firstDaySpotlight 1.9s ease-in-out infinite;
  }

  @keyframes firstDaySpotlight {
    0%,
    100% {
      box-shadow:
        0 0 0 2px #7fa44a,
        0 0 0 5px rgba(181, 215, 129, 0.34);
    }
    50% {
      box-shadow:
        0 0 0 2.5px #6f9838,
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
  width: min(var(--widget-width), calc(100% - 48px));
  margin: 0 auto 48px;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: #fff;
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
  background: #edf6df;
  color: #355a23;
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
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;
`;

export const dismissButton = css`
  && {
    flex: none;
    width: 36px;
    height: 36px;
    margin: -4px -6px 0 0;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 20px;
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
    border: 1px solid #d7e2d1;
    border-radius: 11px;
    background: #f8fbf5;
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
      background: #eef5e6;
      border-color: #b8cca9;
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

export const connectedBanner = css`
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #c6dfb1;
  border-radius: 12px;
  background: #f3f9eb;

  p {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.45;
    color: #2c4a1d;
    font-weight: 550;
  }
`;

export const connectedAction = css`
  && {
    justify-self: start;
    min-height: 36px;
    padding: 6px 12px;
    border: 1px solid #bfd7ab;
    border-radius: 9px;
    background: #fff;
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      background: #edf5e4;
    }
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
    background: #fff;
    color: var(--muted);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover {
      border-color: #b7cbab;
      color: var(--ink);
    }
  }
`;

export const highlightChipActive = css`
  && {
    border-color: #88ae55;
    background: #edf6df;
    color: #2b4e1c;
  }
`;

export const highlightCard = css`
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #e1e8dc;
  border-radius: 12px;
  background: #fafbf8;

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
    border: 1px solid #d5e0cf;
    border-radius: 8px;
    background: #fff;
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
      background: #eef5e6;
      border-color: #b7cbab;
    }
  }
`;
