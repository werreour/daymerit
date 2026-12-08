import { css } from '@linaria/core';
import { cleanSummary } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const mcpSettingsSection = css``;

export const settingsConnect = css`
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 48px;
  padding: 12px 16px;
  margin: 0;
  background: var(--lime);
  border-radius: 10px;
  font-size: 14px;
  font-weight: 650;
  text-align: center;
`;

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
    border-bottom: 1px solid #e2e8de;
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

export const loadMoreButton = css`
  width: 100%;
`;

export const settingsAddress = css`
  margin: 0;
  font-size: 13px;
  color: var(--muted);

  summary {
    min-height: 44px;
    display: flex;
    align-items: center;
    gap: 8px;
    ${cleanSummary}

    .${icon} {
      width: 14px;
      height: 14px;
      transform: rotate(-90deg);
      transition: transform 160ms ease;
    }
  }

  &[open] summary .${icon} {
    transform: rotate(0);
  }
`;

export const connectionUrl = css`
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 8px;

  input {
    min-width: 0;
    width: 100%;
  }

  button {
    flex-shrink: 0;
    white-space: nowrap;
  }
`;
