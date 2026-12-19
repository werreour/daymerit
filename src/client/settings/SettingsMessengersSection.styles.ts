import { COMPACT_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const LinkedAccount = styled.div`
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  gap: var(--space-2);
`;

export const LinkedAccountInfo = styled.div`
  display: grid;
  gap: 2px;
  min-width: 0;

  @container (max-width: 309px) {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }
`;

export const LinkedAccountName = styled.span`
  color: var(--ink);
  font-size: var(--text-control);
  font-weight: 550;
  line-height: 1.35;
`;

export const LinkedAccountState = styled.small`
  color: var(--muted);
  font-size: var(--text-small);
  line-height: 1.35;
  overflow-wrap: anywhere;
`;

export const linkedAccountConnected = css`
  color: var(--positive);
`;

export const LinkedAccountButton = styled.button`
  grid-column: 3;
  white-space: nowrap;
  min-height: var(--control-size);
  padding: 0 14px;
  border: 1px solid var(--field-line);
  border-radius: var(--radius-input);
  background: var(--row-bg);
  color: var(--ink);
  font-size: var(--text-label);
  font-weight: 500;

  &[aria-busy='true'],
  &[data-pending] {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--positive);

    &::before {
      content: '';
      box-sizing: border-box;
      width: 16px;
      height: 16px;
      border: 2px solid var(--dark-border, #d5dfcc);
      border-top-color: currentColor;
      border-radius: 50%;
      animation: messenger-wait 900ms linear infinite;
    }
  }

  &[aria-busy='true'] {
    cursor: progress;
    opacity: 1;
    position: relative;

    &::before {
      position: absolute;
    }
    span {
      opacity: 0;
    }
  }

  /* Keep the same intrinsic column width as Connect during approval. */
  &[data-pending]:enabled {
    &::before {
      width: 12px;
      height: 12px;
      margin-inline: -9px 6px;
    }
    span {
      margin-inline-end: -9px;
    }
  }

  @keyframes messenger-wait {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    &[aria-busy='true']::before,
    &[data-pending]::before {
      animation: none;
    }
  }

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--control-bg);
      border-color: var(--dark-border, #c8d6c1);
    }
  }

  &:disabled:not([aria-busy='true']) {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (max-width: 360px) {
    padding: 0 11px;
    font-size: 13.5px;
  }
`;

export const OpenBotLink = styled.a`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: var(--control-size);
  min-height: var(--control-size);
  padding: 0 12px;
  border-radius: var(--radius-input);
  background: var(--lime);
  color: var(--on-lime);
  font-size: var(--text-label);
  font-weight: 600;
  text-decoration: none;
  ${tapTransition}

  grid-column: 2;

  @container ${COMPACT_MEDIA} {
    padding: 0 9px;
    svg {
      display: none;
    }
  }

  @container (max-width: 309px) {
    grid-column: 1 / 3;
  }

  @media (hover: hover) {
    &:hover {
      background: var(--lime-hover);
    }
  }
`;
