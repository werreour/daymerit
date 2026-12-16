import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const targetDisclosure = css`
  summary {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    padding: 12px 14px;
    border-radius: 13px;
    background: transparent;
    color: var(--ink);
    font-size: 15px;
    font-weight: 550;
    line-height: 1.25;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover {
        background: var(--dark-soft, #eef3ea);
        border-color: var(--dark-border, #d2ddd0);
      }
    }

    .${icon}:first-child {
      width: 19px;
      flex: none;
      color: var(--muted);
    }
    .${icon}:last-child {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      color: var(--muted);
      transition: transform 160ms ease;
    }
  }

  &[open] summary {
    background: var(--dark-soft, #eef3ea);
    border-color: var(--dark-border, #ccd9c8);

    .${icon}:last-child {
      transform: rotate(180deg);
    }
  }
`;

export const summaryCopy = css`
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  min-width: 0;
  gap: 3px 12px;
`;

export const targetTitle = css`
  margin: 0;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
  min-width: 0;
  overflow-wrap: anywhere;
`;

export const targetSummary = css`
  min-width: 0;
  text-align: left;
  color: var(--muted);
  font-size: 14px;
  font-weight: 450;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
`;

export const targetPanel = css`
  display: grid;
  gap: 12px;
  padding: 14px;
  min-width: 0;
`;

export const targetNote = css`
  margin: 0;
  color: var(--muted);
  font-size: 13.5px;
  line-height: 1.5;
`;

export const targetForm = css`
  margin-top: 0;

  label {
    margin: 12px 0 6px;
    font-size: 13px;
    font-weight: 500;
  }
`;

export const periods = css`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  background: var(--soft);
  border-radius: 12px;

  && button {
    min-height: 44px;
    min-width: 0;
    padding: 8px 3px;
    overflow-wrap: anywhere;
    border: 0;
    border-radius: 9px;
    background: transparent;
    font: inherit;
    color: var(--muted);
  }

  && button[aria-pressed='true'] {
    background: var(--dark-lime, white);
    color: var(--dark-on-lime, var(--ink));
    box-shadow: 0 1px 4px #20332116;
  }
`;

export const targetInput = css`
  display: flex;
  gap: 8px;

  input {
    flex: 1;
    width: 0;
    min-height: 44px;
    border-color: var(--dark-border, #d8e1d5);
  }

  button {
    flex-shrink: 0;
    border: 1px solid var(--dark-accent-border, #cedcc0);
    background: var(--dark-accent-soft, #e6efd9);
    font-size: 14px;
    font-weight: 550;

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: var(--accent-hover);
      }
    }
  }
`;

export const preview = css`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 14px 0 0;
  text-align: center;

  dt {
    color: var(--muted);
    font-size: 12px;
  }

  dd {
    margin: 4px 0 0;
    font-size: 16px;
    font-variant-numeric: tabular-nums;
  }
`;

export const buttonLabels = css`
  display: grid;

  > span {
    grid-area: 1 / 1;
  }
`;
