import { DESKTOP_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const spotlightTarget = css`
  && {
    z-index: 4;
    background: var(--accent-soft);
    color: var(--guide-text);
    border-radius: var(--radius-button);
    box-shadow:
      0 0 0 2px var(--guide-ring),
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
        0 0 0 2px var(--guide-ring),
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

export const GuideAside = styled.aside`
  animation: tour-enter 190ms ease-out;

  /* The return transition already moves the entire calendar, including this menu. */
  :root:active-view-transition & {
    animation-duration: 0s;
  }

  width: min(var(--widget-width), calc(100% - 48px));
  margin: 0 auto 48px;
  padding: 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--surface);
  display: grid;
  gap: 18px;
  min-width: 0;

  @media ${DESKTOP_MEDIA} {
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

export const HeaderRow = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
`;

export const HeaderCopy = styled.div`
  display: grid;
  gap: var(--space-1-5);
  min-width: 0;
`;

export const Eyebrow = styled.span`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  justify-self: start;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--action-text);
  font-size: var(--text-caption);
  font-weight: 650;
  line-height: 1.2;
`;

export const Title = styled.h2`
  margin: 0;
  font-size: 22px;
  font-weight: 750;
  line-height: 1.18;
  letter-spacing: -0.035em;
  color: var(--ink);
  text-wrap: balance;
`;

export const Intro = styled.p`
  &:lang(ja) {
    word-break: auto-phrase;
  }

  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
  text-wrap: pretty;
`;

export const DismissButton = styled.button`
  flex: none;
  width: var(--icon-button-size);
  height: var(--icon-button-size);
  margin: -6px -8px 0 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--muted);
  font-size: 26px;
  line-height: 1;
  display: grid;
  place-items: center;
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--paper);
      color: var(--ink);
    }
  }
`;

export const Section = styled.div`
  display: grid;
  gap: var(--space-2-5);
  padding-top: 14px;
  border-top: 1px solid var(--line);
`;

export const SectionLabel = styled.p`
  margin: 0;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--muted);
  letter-spacing: 0.01em;
`;

export const ConnectorList = styled.div`
  display: grid;
  gap: var(--space-2);
`;

export const ConnectorButton = styled.button`
  width: 100%;
  min-height: var(--control-size);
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
  gap: var(--space-2-5);
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--dark-soft, #eef5e6);
      border-color: var(--dark-focus, #b8cca9);
    }
  }
`;

export const ConnectorButtonCopy = styled.span`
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
    font-size: var(--text-caption);
    color: var(--muted);
    line-height: 1.3;
  }
`;

export const HighlightTabs = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
`;

export const HighlightChip = styled.button`
  min-height: 36px;
  padding: 6px 11px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      border-color: var(--dark-focus, #b7cbab);
      color: var(--ink);
    }
  }
`;

export const highlightChipActive = css`
  border-color: var(--dark-accent-border, #88ae55);
  background: var(--accent-soft);
  color: var(--guide-text);
`;

export const HighlightCard = styled.div`
  display: grid;
  gap: var(--space-2-5);
  padding: 12px 14px;
  border: 1px solid var(--dark-line, #e1e8dc);
  border-radius: var(--radius-card);
  background: var(--panel-bg);

  p {
    margin: 0;
    font-size: var(--text-small);
    line-height: 1.5;
    color: var(--ink);
    text-wrap: pretty;
    word-break: auto-phrase;
  }
`;

export const HighlightActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
`;

export const previewLink = css`
  display: inline-flex;
  align-items: center;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--dark-border, #d5e0cf);
  border-radius: var(--radius-small);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--dark-soft, #eef5e6);
      border-color: var(--dark-focus, #b7cbab);
    }
  }
`;
