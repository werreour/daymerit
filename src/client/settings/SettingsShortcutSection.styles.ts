import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const shortcutCard = css`
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
`;

export const shortcutRow = css`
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

export const shortcutHeader = css`
  display: grid;
  gap: 3px;
`;

export const fieldLabel = css`
  font-size: 12px;
  font-weight: 550;
  line-height: 1.3;
  color: var(--muted);
`;

export const statusValue = css`
  margin: 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 550;
  line-height: 1.4;
`;

export const activeMark = css`
  color: #486b40;
`;

export const emptyValue = css`
  margin: 0;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.45;
`;

export const statusSubtle = css`
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.4;
`;

export const nowrapDate = css`
  white-space: nowrap;
`;

export const actionRow = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;

  @media (max-width: 420px) {
    gap: 6px;
  }
`;

export const primaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 14px;
    border: 0;
    border-radius: 10px;
    background: var(--lime);
    color: var(--ink);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.2;
    text-decoration: none;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      filter: brightness(0.96);
    }
  }
`;

export const secondaryButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 13px;
    border: 1px solid #d5e0cf;
    border-radius: 10px;
    background: #f5f8f2;
    color: var(--ink);
    font-size: 14px;
    font-weight: 550;
    line-height: 1.2;
    text-decoration: none;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #edf2e8;
      border-color: #c5d6bc;
    }
  }
`;

export const subtleDangerButton = css`
  && {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 13px;
    border: 1px solid #ecd5cf;
    border-radius: 10px;
    background: #fdf8f7;
    color: #9e3f2b;
    font-size: 14px;
    font-weight: 500;
    line-height: 1.2;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #faeae6;
      border-color: #e3bfb6;
    }
  }
`;

export const confirmBox = css`
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid #ecd5cf;
  border-radius: 10px;
  background: #fdf8f7;

  p {
    margin: 0;
    color: var(--ink);
    font-size: 13.5px;
    line-height: 1.45;
  }
`;

export const dangerConfirmButton = css`
  && {
    min-height: 44px;
    padding: 0 14px;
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
`;

export const cancelButton = css`
  && {
    min-height: 44px;
    padding: 0 14px;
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

export const tokenBanner = css`
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid #dce7d3;
  border-radius: 10px;
  background: #f2f7ed;
`;

export const tokenRow = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
`;

export const tokenValue = css`
  flex: 1 1 200px;
  min-width: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fff;
  border: 1px solid #d5e2cc;
  color: var(--ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.45;
  word-break: break-all;
  user-select: all;
`;

export const copyButton = css`
  && {
    flex-shrink: 0;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid #cedcc0;
    border-radius: 8px;
    background: #fff;
    color: var(--ink);
    font-size: 13.5px;
    font-weight: 550;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: #e6efd9;
    }
  }
`;

export const tokenHint = css`
  margin: 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: #36522f;
`;

export const installRow = css`
  display: grid;
  gap: 6px;
`;

export const installLink = css`
  width: fit-content;
  max-width: 100%;
`;

export const setupDisclosure = css`
  summary {
    ${cleanSummary}
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    min-height: 28px;
    color: var(--muted);
    font-size: 13.5px;
    font-weight: 550;
    cursor: pointer;

    .${icon} {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
      transition: transform 160ms ease;
    }
  }

  &[open] summary {
    color: var(--ink);

    .${icon} {
      transform: rotate(180deg);
    }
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
    flex: 1 1 200px;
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
