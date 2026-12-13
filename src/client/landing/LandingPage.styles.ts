import { css } from '@linaria/core';

export const languagePicker = css`
  position: relative;
  font-size: 13px;
  summary {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 44px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 12px;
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
      width: 42px;
      min-height: 42px;
      border-radius: 50%;
    }
    summary span,
    summary .language-chevron {
      display: none;
    }
  }
  @media (max-width: 760px) {
    position: static;
    summary {
      width: 38px;
      min-height: 38px;
    }
  }
  @media (max-width: 380px) {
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
    gap: 6px;
    width: min(320px, calc(100vw - 44px));
    max-height: min(440px, 70dvh);
    overflow-y: auto;
    padding: 10px;
    background: var(--white);
    border: 1px solid var(--line);
    border-radius: 16px;
    box-shadow: 0 8px 28px #263b211a;
  }
  button {
    min-height: 44px;
    padding: 10px;
    border: 1px solid transparent;
    border-radius: 9px;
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
