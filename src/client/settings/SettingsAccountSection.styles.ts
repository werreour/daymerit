import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const accountCard = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content max-content;
  column-gap: 8px;
  container-type: inline-size;

  & > div {
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }

  & > div > * {
    grid-column: 1 / -1;
  }
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
`;

export const accountRow = css`
  display: grid;
  gap: 10px;
  padding: 14px;

  & + & {
    border-top: 1px solid var(--line);
  }

  @media (max-width: 420px) {
    padding: 12px;
  }
`;

export const accountRowHeader = css`
  display: grid;
  gap: 3px;
`;

export const accountFieldLabel = css`
  font-size: 12px;
  font-weight: 550;
  line-height: 1.3;
  color: var(--muted);
`;

export const accountEmailValue = css`
  margin: 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 550;
  line-height: 1.4;
  overflow-wrap: anywhere;
`;

export const verifiedMark = css`
  color: var(--positive);
`;

export const accountEmptyValue = css`
  margin: 0;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.45;
`;

export const accountStatusBanner = css`
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--dark-accent-border, #dce7d3);
  border-radius: 9px;
  background: var(--dark-accent-soft, #f2f7ed);
  color: var(--dark-positive, #36522f);
  font-size: 13px;
  line-height: 1.45;
`;

export const emailActions = css`
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;

  @media (max-width: 420px) {
    gap: 6px;
  }
`;

export const emailActionPrimary = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 13px;
    border: 1px solid var(--dark-accent-border, #d5e0cf);
    border-radius: 10px;
    background: var(--dark-soft, #edf2e8);
    color: var(--ink);
    font-size: 14px;
    font-weight: 550;
    line-height: 1.2;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-accent-hover, #e3ecd8);
      border-color: var(--dark-border, #c5d6bc);
    }
  }

  @media (max-width: 420px) {
    && {
      padding: 0 11px;
      font-size: 13.5px;
    }
  }
`;

export const settingsEmailLink = css`
  flex: 0 0 auto;
  max-width: 100%;

  &[open] {
    flex: 1 0 100%;
  }

  summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    max-width: 100%;
    min-height: 44px;
    padding: 0 12px;
    border: 1px solid var(--dark-line, #d9e2d5);
    border-radius: 10px;
    background: var(--dark-paper, #f5f8f2);
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
    line-height: 1.2;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover:not([aria-disabled='true']) {
        background: var(--dark-soft, #edf2e8);
        border-color: var(--dark-border, #c8d6c1);
      }
    }

    &[aria-disabled='true'] {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .${icon} {
      width: 13px;
      height: 13px;
      flex-shrink: 0;
      color: var(--muted);
      transition: transform 160ms ease;
    }

    @media (max-width: 420px) {
      gap: 5px;
      padding: 0 10px;
      font-size: 13.5px;
    }
  }

  &[open] summary {
    background: var(--dark-soft, #edf2e8);
    border-color: var(--dark-border, #b7c9ae);

    .${icon} {
      transform: rotate(180deg);
    }
  }
`;

export const addEmailForm = css`
  display: grid;
  gap: 10px;
  margin-top: 10px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);

  label {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
  }

  input {
    border-color: var(--dark-border, #d8e1d5);
    min-height: 44px;
  }

  button {
    width: 100%;
    min-height: 44px;
    margin-top: 2px;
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

export const removeEmailButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 12px;
    border: 1px solid var(--dark-danger-line, #ecd5cf);
    border-radius: 10px;
    background: var(--dark-danger-soft, #fdf8f7);
    color: var(--dark-negative, #9e3f2b);
    font-size: 14px;
    font-weight: 500;
    line-height: 1.2;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-danger-hover, #faeae6);
      border-color: var(--dark-negative, #e3bfb6);
    }
  }

  &&:disabled {
    border-color: var(--line);
    background: var(--paper);
    color: var(--muted);
    opacity: 0.7;
    cursor: not-allowed;
  }

  @media (max-width: 420px) {
    && {
      padding: 0 10px;
      font-size: 13.5px;
    }
  }
`;

export const removeEmailNote = css`
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--muted);
`;

export const removeEmailConfirm = css`
  display: grid;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--dark-danger-line, #ecd5cf);
  border-radius: 10px;
  background: var(--dark-danger-soft, #fdf8f7);
`;

export const removeConfirmText = css`
  margin: 0;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.5;
`;

export const removeEmailActions = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`;

export const dangerActionButton = css`
  && {
    min-height: 44px;
    padding: 8px 16px;
    border: 0;
    border-radius: 10px;
    background: var(--danger-action);
    color: var(--on-danger);
    font-size: 14px;
    font-weight: 600;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--danger-action-hover);
    }
  }

  &&:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

export const cancelActionButton = css`
  && {
    min-height: 44px;
    padding: 8px 16px;
    border: 1px solid var(--dark-line, #dce3da);
    border-radius: 10px;
    background: var(--surface);
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--paper);
    }
  }
`;

export const linkedAccount = css`
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  gap: 8px;
`;

export const linkedAccountInfo = css`
  display: grid;
  gap: 2px;
  min-width: 0;

  @container (max-width: 309px) {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
`;

export const linkedAccountName = css`
  color: var(--ink);
  font-size: 15px;
  font-weight: 550;
  line-height: 1.35;
`;

export const linkedAccountState = css`
  color: var(--muted);
  font-size: 13px;
  line-height: 1.35;
  overflow-wrap: anywhere;
`;

export const linkedAccountConnected = css`
  color: var(--positive);
`;

export const linkedAccountButton = css`
  && {
    grid-column: 3;
    white-space: nowrap;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid var(--dark-line, #d9e2d5);
    border-radius: 10px;
    background: var(--dark-paper, #f5f8f2);
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
  }

  &&[aria-busy='true'],
  &&[data-pending] {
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

  &&[aria-busy='true'] {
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
  &&[data-pending]:enabled {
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
    &&[aria-busy='true']::before,
    &&[data-pending]::before {
      animation: none;
    }
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-soft, #edf2e8);
      border-color: var(--dark-border, #c8d6c1);
    }
  }

  &&:disabled:not([aria-busy='true']) {
    opacity: 0.55;
    cursor: not-allowed;
  }

  @media (max-width: 360px) {
    && {
      padding: 0 11px;
      font-size: 13.5px;
    }
  }
`;

export const openBot = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  background: var(--lime);
  color: var(--on-lime);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  ${tapTransition}

  grid-column: 2;

  @container (max-width: 380px) {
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

export const emptyEmail = css`
  padding: 0;
  > p:not([hidden]) {
    margin: 12px;
  }
`;

export const emailDisclosure = css`
  flex: 1 1 100%;
  min-width: 0;
  > summary {
    display: flex;
    align-items: center;
    min-height: 52px;
    padding: 8px 14px;
    border-radius: 14px 14px 0 0;
    gap: 12px;
    font-size: 16px;
    font-weight: 520;
    ${cleanSummary}
    ${tapTransition}
    .${icon}:first-child {
      flex: none;
      color: var(--positive);
      width: 20px;
      height: 21px;
    }
    .${icon}:last-child {
      flex: none;
      width: 15px;
      height: 15px;
      margin-left: auto;
      color: var(--muted);
      transition: transform 160ms ease;
    }
    @media (hover: hover) {
      &:hover {
        background: var(--soft);
      }
    }
  }
  &[open] > summary .${icon}:last-child {
    transform: rotate(180deg);
  }
  > form {
    margin: 0;
    border: none;
  }
`;
