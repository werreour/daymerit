import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const accountCard = css`
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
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
  color: #486b40;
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
  border: 1px solid #dce7d3;
  border-radius: 9px;
  background: #f2f7ed;
  color: #36522f;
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
    border: 1px solid #d5e0cf;
    border-radius: 10px;
    background: #edf2e8;
    color: var(--ink);
    font-size: 14px;
    font-weight: 550;
    line-height: 1.2;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #e3ecd8;
      border-color: #c5d6bc;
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
    border: 1px solid #d9e2d5;
    border-radius: 10px;
    background: #f5f8f2;
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
    line-height: 1.2;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover:not([aria-disabled='true']) {
        background: #edf2e8;
        border-color: #c8d6c1;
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
    background: #edf2e8;
    border-color: #b7c9ae;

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
    border-color: #d8e1d5;
    min-height: 44px;
  }

  button {
    width: 100%;
    min-height: 44px;
    margin-top: 2px;
    border: 1px solid #cedcc0;
    background: #e6efd9;
    font-size: 14px;
    font-weight: 550;

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: #dce8cb;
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
    border: 1px solid #ecd5cf;
    border-radius: 10px;
    background: #fdf8f7;
    color: #9e3f2b;
    font-size: 14px;
    font-weight: 500;
    line-height: 1.2;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #faeae6;
      border-color: #e3bfb6;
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
  border: 1px solid #ecd5cf;
  border-radius: 10px;
  background: #fdf8f7;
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
    background: #a34632;
    color: #fff;
    font-size: 14px;
    font-weight: 600;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #8f3926;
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
    border: 1px solid #dce3da;
    border-radius: 10px;
    background: #fff;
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
`;

export const linkedAccountInfo = css`
  display: grid;
  gap: 2px;
  min-width: 0;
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
  white-space: nowrap;
`;

export const linkedAccountConnected = css`
  color: #486b40;
`;

export const linkedAccountButton = css`
  && {
    flex-shrink: 0;
    white-space: nowrap;
    min-height: 44px;
    padding: 0 14px;
    border: 1px solid #d9e2d5;
    border-radius: 10px;
    background: #f5f8f2;
    color: var(--ink);
    font-size: 14px;
    font-weight: 500;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #edf2e8;
      border-color: #c8d6c1;
    }
  }

  &&:disabled {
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

export const telegramPendingLink = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: #f3f6f0;
  color: var(--ink);
  font-size: 14px;
  font-weight: 550;
  text-decoration: none;

  &::before {
    content: '';
    width: 12px;
    height: 12px;
    margin-right: 10px;
    border: 2px solid #d5dfcc;
    border-top-color: #486b40;
    border-radius: 50%;
    animation: settings-tg-waiting 900ms linear infinite;
  }

  @keyframes settings-tg-waiting {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    &::before {
      animation: none;
    }
  }
`;
