import { css } from '@linaria/core';
import { cleanSummary } from '../styles/mixins/controls.js';

export const shortcutStatusRow = css`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
`;

export const shortcutMeta = css`
  display: grid;
  gap: 2px;
  min-width: 0;
  font-size: 13px;
  color: var(--ink);

  small {
    color: var(--muted);
    font-size: 12px;
  }
`;

export const nowrapDate = css`
  white-space: nowrap;
`;

export const shortcutActions = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex: 1 1 auto;
  justify-content: flex-end;

  button {
    flex: 1 1 auto;
  }
`;

export const primaryAction = css`
  && {
    background: var(--lime);
    font-weight: 650;
  }
`;

export const confirmBox = css`
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink);

  p {
    margin: 0;
  }
`;

export const confirmActions = css`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  button {
    flex: 1 1 auto;
  }
`;

export const tokenCard = css`
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--positive-pill-bg);
`;

export const tokenHeader = css`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 650;
`;

export const tokenValue = css`
  display: block;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  word-break: break-all;
  user-select: all;
`;

export const tokenHint = css`
  margin: 0;
  font-size: 12px;
  color: var(--muted);
`;

export const setupDisclosure = css`
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 14px;
  background: var(--surface);

  summary {
    ${cleanSummary}
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
`;

export const setupBody = css`
  display: grid;
  gap: 12px;
  margin-top: 12px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
`;

export const endpointRow = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;

  code {
    flex: 1 1 220px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--paper);
    border: 1px solid var(--line);
    color: var(--ink);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    overflow-wrap: anywhere;
    user-select: all;
  }

  button {
    flex-shrink: 0;
  }
`;

export const setupSteps = css`
  margin: 0;
  padding-left: 20px;
  display: grid;
  gap: 6px;
  color: var(--ink);

  li {
    overflow-wrap: anywhere;
  }
`;
