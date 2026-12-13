import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const emptyConnections = css`
  padding: 0;
  border: 0;
  color: var(--muted);
  font-size: 14px;
`;

export const tokenList = css`
  margin: 0;
  padding: 0;
  list-style: none;

  li:not(.${emptyConnections}) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 0;
    border-bottom: 1px solid var(--dark-line, #e2e8de);
    overflow-wrap: anywhere;

    button {
      flex-shrink: 0;
      white-space: nowrap;
    }
  }
`;

export const connectionInfo = css`
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;

  small {
    color: var(--muted);
    font-size: 12px;
  }
`;

export const embeddedSection = css`
  display: grid;
  gap: 12px;
  margin-top: 20px;
  padding: 20px 24px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);

  > h3 {
    margin: 0;
    font-size: 16px;
  }

  button {
    min-height: 44px;
    border: 1px solid var(--dark-line, #d9e2d5);
    border-radius: 10px;
    padding: 0 14px;
    background: var(--dark-paper, #f5f8f2);
    color: var(--ink);
    font: inherit;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    ${tapTransition}

    &:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
  }

  @media (hover: hover) {
    button:hover:not(:disabled) {
      background: var(--dark-soft, #e9f0e4);
      border-color: var(--dark-border, #c5d4be);
    }
  }

  @media (max-width: 420px) {
    padding: 18px;
  }
`;

export const loadMoreButton = css`
  width: 100%;
`;
