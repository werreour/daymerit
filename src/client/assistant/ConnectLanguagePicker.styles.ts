import { languageGrid } from '../ui/language-grid.js';
import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { css } from '@linaria/core';

export const connectLanguagePicker = css`
  position: relative;
  font-size: var(--text-small);

  summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 40px;
    padding: 8px 11px;
    border: 1px solid var(--control-line);
    border-radius: 11px;
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
    list-style: none;
    white-space: nowrap;
    transition: background 140ms ease;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  &[open] summary,
  summary:hover {
    background: var(--row-hover);
  }

  .language-chevron {
    transition: transform 160ms ease;
  }

  &[open] .language-chevron {
    transform: rotate(180deg);
  }

  @media (max-width: 359px) {
    summary span {
      display: none;
    }
  }

  @media ${NARROW_MEDIA} {
    summary {
      gap: 5px;
      padding: 8px 9px;
    }
  }

  @media (min-width: 360px) and ${NARROW_MEDIA} {
    summary svg:first-child {
      display: none;
    }
  }

  > div {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 25;
    ${languageGrid}
    width: min(320px, calc(100vw - 40px));
    max-height: min(440px, 70dvh);
    overflow-y: auto;
    padding: 10px;
    background: var(--surface);
    border: 1px solid var(--control-line);
    border-radius: var(--radius-panel);
    box-shadow: 0 8px 28px var(--dark-menu-shadow, #263b211a);
  }

  button:hover {
    background: var(--row-hover);
  }

  button[aria-checked='true'] {
    background: var(--dark-accent-soft, #f4f6ef);
    border-color: var(--dark-accent-border, #b2c5a5);
    font-weight: 600;
  }

  @media (prefers-reduced-motion: reduce) {
    summary,
    .language-chevron {
      transition: none;
    }
  }
`;
