import { COMPACT_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { css } from '@linaria/core';

export const languagePicker = css`
  position: relative;
  font-size: var(--text-small);
  summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-height: var(--control-size);
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    cursor: pointer;
    list-style: none;
    white-space: nowrap;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  &[open] summary {
    background: var(--pale);
  }
  .language-chevron {
    transition: transform 160ms ease;
  }
  &[open] .language-chevron {
    transform: rotate(180deg);
  }
  @media (max-width: 1320px) {
    summary {
      padding: 0;
      width: var(--icon-button-size);
      min-height: var(--icon-button-size);
      border-radius: 50%;
    }
    summary span,
    summary .language-chevron {
      display: none;
    }
  }
  @media ${MOBILE_MEDIA} {
    position: static;
    summary {
      width: 38px;
      min-height: 38px;
    }
  }
  @media ${COMPACT_MEDIA} {
    summary {
      width: 34px;
      min-height: 34px;
    }
  }
  > div {
    position: absolute;
    top: calc(100% + 10px);
    right: 0;
    z-index: 3;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-1-5);
    width: min(320px, calc(100vw - 44px));
    max-height: min(440px, 70dvh);
    overflow-y: auto;
    padding: 10px;
    background: var(--white);
    border: 1px solid var(--line);
    border-radius: var(--radius-panel);
    box-shadow: 0 8px 28px #263b211a;
  }
  button {
    min-height: var(--control-size);
    padding: 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-button);
    background: var(--white);
    font: inherit;
    text-align: left;
  }
  button:hover {
    background: var(--pale);
  }
  button[aria-checked='true'] {
    background: var(--pale);
    border-color: #b2c5a5;
    font-weight: 600;
  }
`;
