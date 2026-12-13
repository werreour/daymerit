import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const dateGrid = css`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
`;

export const weekday = css`
  text-align: center;
  font-size: 12px;
  color: var(--muted);
  font-weight: 620;
  padding-block: 3px 8px;

  @media (min-width: 761px) {
    font-size: 13px;
    padding-bottom: 14px;
  }
`;

export const weekRow = css`
  position: relative;

  & + & {
    margin-top: 2px;
  }

  @media (min-width: 761px) {
    & + & {
      margin-top: 3px;
    }
  }
`;

export const weekBookmark = css`
  display: grid;
  place-items: center;
  position: absolute;
  z-index: auto;
  right: calc(100% + 5px);
  top: 14px;
  transform: translateY(-50%);
  width: 27px;
  min-height: 32px;
  padding-right: 6px;
  background: transparent;
  color: var(--muted);
  border: 0;
  border-radius: 7px 0 0 7px;
  box-shadow: none;
  font-size: 11px;
  font-weight: 670;
  font-variant-numeric: tabular-nums;
  transition: color 140ms ease;

  &:hover,
  &[aria-current] {
    background: transparent;
    color: var(--dark-positive, #355a23);
  }

  &[aria-current] {
    font-weight: 800;
  }

  &:active {
    color: var(--dark-positive, #355a23);
  }

  @media (hover: hover) {
    &:hover {
      text-decoration: underline;
      text-underline-offset: 3px;
    }
  }

  @media (min-width: 761px) {
    top: 20.8px;
    right: calc(100% + 13px);
    width: 40px;
    min-height: 40px;
    font-size: 12px;
  }

  @media (max-width: 760px) {
    top: 21px;
    width: 44px;
    min-height: 44px;
    font-size: 12px;
  }

  @media (max-width: 350px) {
    right: calc(100% + 2px);
    width: 44px;
  }
`;

export const dateNum = css`
  font-size: 15px;
  font-weight: 670;
  line-height: 1.2;

  @media (min-width: 761px) {
    font-size: 18px;
    font-weight: 580;
  }
`;

export const dateCell = css`
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  min-height: 43px;
  border-radius: 8px;
  padding: 5px 0 4px;
  font-variant-numeric: tabular-nums;
  ${tapTransition}

  &:hover {
    background: var(--soft);
  }

  &[aria-current] {
    background: var(--lime);

    .${dateNum} {
      color: var(--dark-on-lime, #253817);
    }
  }

  /* Today's tile stays bright, including when the rest of the calendar is dark. */
  :root.dark &[aria-current] {
    --muted: var(--on-lime);
    --negative: var(--danger-line);
  }

  @media (min-width: 761px) {
    min-height: 67px;
    padding-top: 10px;
  }

  @media (max-width: 760px) {
    min-height: 54px;
    padding-top: 12px;
  }
`;

export const dateSelected = css`
  @media (min-width: 761px) {
    body.panel-open &:not([aria-current]) {
      box-shadow: inset 0 0 0 1px var(--dark-focus, #dce5d2);
    }
  }
`;

export const datePoints = css`
  font-size: 11px;
  color: var(--muted);
  line-height: 1.15;
  margin-top: 3px;

  @media (min-width: 761px) {
    font-size: 12px;
    margin-top: 6px;
  }
`;

export const datePointsNegative = css`
  color: var(--negative);
`;
