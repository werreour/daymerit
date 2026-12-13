import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const shortcutEmbedded = css`
  &:lang(ja) {
    word-break: auto-phrase;
  }
  display: grid;
  gap: 10px;
`;

export const shortcutRowEmbedded = css`
  display: grid;
  gap: 8px;
`;

export const embeddedLabel = css`
  display: block;
  font-size: 13px;
  color: var(--muted);
`;

export const embeddedBar = css`
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 8px;
`;

export const embeddedValueBox = css`
  flex: 1 1 220px;
  min-width: 0;
  min-height: 44px;
  display: flex;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--dark-line, #e0e7dc);
  border-radius: 9px;
  background: var(--dark-paper, #fafbf8);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.4;
  box-sizing: border-box;
`;

export const embeddedValueMuted = css`
  color: var(--muted);
`;

export const embeddedCode = css`
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  overflow-wrap: anywhere;
  user-select: all;
`;

export const embeddedActions = css`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
`;

export const embeddedActionButton = css`
  && {
    flex-shrink: 0;
    white-space: nowrap;
    cursor: pointer;
    border: 0;
    border-radius: 9px;
    background: var(--dark-soft, #edf2e8);
    color: var(--ink);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
    min-height: 44px;
    padding: 10px 14px;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-accent-hover, #e1ead9);
    }
  }

  &&:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`;

export const embeddedDangerButton = css`
  && {
    flex-shrink: 0;
    white-space: nowrap;
    cursor: pointer;
    border: 1px solid var(--danger-line);
    border-radius: 9px;
    background: var(--dark-danger-soft, #fbf3f1);
    color: var(--negative);
    font: inherit;
    font-size: 13px;
    font-weight: 550;
    min-height: 44px;
    padding: 10px 14px;
    ${tapTransition}
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-danger-hover, #f6e6e1);
      border-color: var(--dark-negative, #e3c1b8);
    }
  }

  &&:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`;

export const embeddedHint = css`
  margin: 0;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.45;
`;

export const fieldLabel = css`
  font-size: 12px;
  font-weight: 550;
  line-height: 1.3;
  color: var(--muted);
`;

export const activeMark = css`
  color: var(--positive);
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

export const confirmBox = css`
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--dark-danger-line, #ecd5cf);
  border-radius: 10px;
  background: var(--dark-danger-soft, #fdf8f7);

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
`;

export const cancelButton = css`
  && {
    min-height: 44px;
    padding: 0 14px;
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

export const copyButton = css`
  && {
    flex-shrink: 0;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--dark-accent-border, #cedcc0);
    border-radius: 8px;
    background: var(--surface);
    color: var(--ink);
    font-size: 13.5px;
    font-weight: 550;
  }

  @media (hover: hover) {
    &&:hover:not(:disabled) {
      background: var(--dark-accent-soft, #e6efd9);
    }
  }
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
