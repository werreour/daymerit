import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const Sprite = styled.svg`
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
  width: var(--icon-button-size);
  height: var(--icon-button-size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-button);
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

  @media ${MOBILE_MEDIA} {
    display: flex;
    justify-content: center;
    padding: 0 0 10px;
    cursor: grab;
    touch-action: none;

    &::before {
      content: '';
      width: 38px;
      height: 4px;
      border-radius: var(--radius-pill);
      background: var(--dark-border, #d2dcd0);
    }
  }
`;

export const wordmark = css`
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding-block: 4px;
  font-size: 21px;
  font-weight: 760;
  letter-spacing: -0.055em;
`;

export const BrandMark = styled.img`
  display: block;
  flex-shrink: 0;
  width: 23px;
  height: 23px;
  object-fit: contain;
`;

export const DialogActions = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: 24px;

  button {
    padding: 9px 16px;
    border: 0;
    border-radius: var(--radius-button);
    background: var(--soft);
    font-size: var(--text-label);
    font-weight: 650;
  }

  button[value='apply'] {
    background: var(--lime);
    color: var(--on-lime);
  }
`;

export const PrimaryButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--control-size);
  padding: 10px 16px;
  border: 0;
  border-radius: var(--radius-button);
  background: var(--lime);
  color: var(--on-lime);
  font: inherit;
  font-size: var(--text-label);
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

export const InlineLink = styled.a`
  display: inline-block;
  padding: 10px 0;
  color: var(--positive);
  text-decoration: underline;
  text-underline-offset: 4px;
`;

export const sourceLink = css`
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 24px;
  color: var(--muted, #58675e);
  text-decoration: none;
  font-size: var(--text-label);

  &:hover {
    color: var(--ink);
  }

  .${icon} {
    width: 20px;
    height: 20px;
  }
`;

export const LegalNav = styled.nav`
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
  font-size: var(--text-small);
  color: var(--muted);

  a {
    display: inline-flex;
    align-items: center;
    min-height: var(--control-size);
    text-underline-offset: 4px;
    &:hover {
      color: var(--ink);
    }
  }
`;

export const RetryButton = styled(PrimaryButton)`
  white-space: normal;
  flex-shrink: 1;
  margin-top: 12px;
`;

export const CloseButton = styled.button`
  && {
    width: var(--control-size);
    height: var(--control-size);
    margin-right: -10px;
    font-size: 28px;
    font-weight: 400;
    line-height: 1;
    color: var(--muted);
  }
`;
