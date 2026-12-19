import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const emptyConnections = css`
  padding: 0;
  border: 0;
  color: var(--muted);
  font-size: var(--text-label);
`;

export const TokenList = styled.ul`
  margin: 0;
  padding: 0;
  list-style: none;

  li:not(.${emptyConnections}) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-3);
    padding: 12px 0;
    border-bottom: 1px solid var(--panel-line);
    overflow-wrap: anywhere;

    button {
      flex-shrink: 0;
      white-space: nowrap;
    }
  }
`;

export const ConnectionInfo = styled.div`
  display: grid;
  flex: 1;
  gap: 2px;
  min-width: 0;

  small {
    color: var(--muted);
    font-size: var(--text-caption);
  }
`;

export const EmbeddedSection = styled.section`
  display: grid;
  gap: var(--space-3);
  margin-top: 20px;
  padding: 20px 24px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--surface);

  > h3 {
    margin: 0;
    font-size: var(--text-body);
  }

  button {
    min-height: var(--control-size);
    border: 1px solid var(--field-line);
    border-radius: var(--radius-input);
    padding: 0 14px;
    background: var(--row-bg);
    color: var(--ink);
    font: inherit;
    font-size: var(--text-label);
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

  @media ${NARROW_MEDIA} {
    padding: 18px;
  }
`;

export const LoadMoreButton = styled.button`
  width: 100%;
`;
