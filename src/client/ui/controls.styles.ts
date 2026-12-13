import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const iconLibrary = css`
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
`;

export const icon = css`
  width: 21px;
  height: 21px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
`;

export const iconButton = css`
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 42px;
  height: 42px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  ${tapTransition}

  &[aria-current] {
    background: var(--soft);
  }

  @media (hover: hover) {
    &:hover {
      background: var(--soft);
    }
  }
`;

export const sheetHandle = css`
  display: none;

  @media (max-width: 760px) {
    display: flex;
    justify-content: center;
    padding: 0 0 10px;
    cursor: grab;
    touch-action: none;

    &::before {
      content: '';
      width: 38px;
      height: 4px;
      border-radius: 999px;
      background: var(--dark-border, #d2dcd0);
    }
  }
`;

export const wordmark = css`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-block: 4px;
  font-size: 21px;
  font-weight: 760;
  letter-spacing: -0.055em;
`;

export const brandMark = css`
  display: block;
  flex-shrink: 0;
  width: 23px;
  height: 23px;
  object-fit: contain;
`;

export const dialogActions = css`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 24px;

  button {
    padding: 9px 16px;
    border: 0;
    border-radius: 9px;
    background: var(--soft);
    font-size: 14px;
    font-weight: 650;
  }

  button[value='apply'] {
    background: var(--lime);
    color: var(--on-lime);
  }
`;

export const actionButton = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 10px 16px;
  border: 0;
  border-radius: 9px;
  background: var(--lime);
  color: var(--on-lime);
  font: inherit;
  font-size: 14px;
  font-weight: 650;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  ${tapTransition}

  @media (hover: hover) {
    &:hover {
      background: var(--lime-hover);
    }
  }
`;

export const inlineLink = css`
  display: inline-block;
  padding: 10px 0;
  color: var(--positive);
  text-decoration: underline;
  text-underline-offset: 4px;
`;

export const sourceLink = css`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 24px;
  color: var(--muted, #58675e);
  text-decoration: none;
  font-size: 14px;

  &:hover {
    color: var(--ink);
  }

  .${icon} {
    width: 20px;
    height: 20px;
  }
`;

export const legalLinks = css`
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
  font-size: 13px;
  color: var(--muted);

  a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    text-underline-offset: 4px;
    &:hover {
      color: var(--ink);
    }
  }
`;
