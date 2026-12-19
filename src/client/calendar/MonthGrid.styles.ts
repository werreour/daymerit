import { DESKTOP_MEDIA, MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const DateGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
`;

export const Weekday = styled.span`
  text-align: center;
  font-size: var(--text-caption);
  color: var(--muted);
  font-weight: 620;
  padding-block: 3px 8px;

  @media ${DESKTOP_MEDIA} {
    font-size: var(--text-small);
    padding-bottom: 14px;
  }
`;

export const WeekRow = styled.div`
  position: relative;

  & + & {
    margin-top: 2px;
  }

  @media ${DESKTOP_MEDIA} {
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
    color: var(--action-text);
  }

  &[aria-current] {
    font-weight: 800;
  }

  &:active {
    color: var(--action-text);
  }

  @media (hover: hover) {
    &:hover {
      text-decoration: underline;
      text-underline-offset: 3px;
    }
  }

  @media ${DESKTOP_MEDIA} {
    top: 20.8px;
    right: calc(100% + 13px);
    width: 40px;
    min-height: 40px;
    font-size: var(--text-caption);
  }

  @media ${MOBILE_MEDIA} {
    top: 21px;
    width: var(--control-size);
    min-height: var(--control-size);
    font-size: var(--text-caption);
  }

  @media (max-width: 350px) {
    right: calc(100% + 2px);
    width: var(--control-size);
  }
`;

export const dateNum = css`
  font-size: var(--text-control);
  font-weight: 670;
  line-height: 1.2;

  @media ${DESKTOP_MEDIA} {
    font-size: var(--text-heading);
    font-weight: 580;
  }
`;

export const dateCell = css`
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  min-height: 43px;
  border-radius: var(--radius-small);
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

  @media ${DESKTOP_MEDIA} {
    min-height: 67px;
    padding-top: 10px;
  }

  @media ${MOBILE_MEDIA} {
    min-height: 54px;
    padding-top: 12px;
  }
`;

export const dateSelected = css`
  @media ${DESKTOP_MEDIA} {
    body.panel-open &:not([aria-current]) {
      box-shadow: inset 0 0 0 1px var(--dark-focus, #dce5d2);
    }
  }
`;

export const DatePoints = styled.span`
  font-size: 11px;
  color: var(--muted);
  line-height: 1.15;
  margin-top: 3px;

  @media ${DESKTOP_MEDIA} {
    font-size: var(--text-caption);
    margin-top: 6px;
  }
`;

export const datePointsNegative = css`
  color: var(--negative);
`;
