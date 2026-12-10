import { css } from '@linaria/core';

export const connectLanguagePicker = css`
  position: relative;
  font-size: 13px;

  summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 40px;
    padding: 8px 11px;
    border: 1px solid #e0e7dc;
    border-radius: 11px;
    background: #fff;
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
    background: #f4f6ef;
  }

  .language-chevron {
    transition: transform 160ms ease;
  }

  &[open] .language-chevron {
    transform: rotate(180deg);
  }

  @media (max-width: 420px) {
    summary {
      gap: 5px;
      padding: 8px 9px;
    }

    summary svg:first-child {
      display: none;
    }
  }

  > div {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 25;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    width: min(320px, calc(100vw - 40px));
    max-height: min(440px, 70dvh);
    overflow-y: auto;
    padding: 10px;
    background: #fff;
    border: 1px solid #e0e7dc;
    border-radius: 16px;
    box-shadow: 0 8px 28px #263b211a;
  }

  button {
    min-height: 44px;
    padding: 10px;
    border: 1px solid transparent;
    border-radius: 9px;
    background: #fff;
    color: var(--ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  button:hover {
    background: #f4f6ef;
  }

  button[aria-checked='true'] {
    background: #f4f6ef;
    border-color: #b2c5a5;
    font-weight: 600;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  @media (prefers-reduced-motion: reduce) {
    summary,
    .language-chevron {
      transition: none;
    }
  }
`;
