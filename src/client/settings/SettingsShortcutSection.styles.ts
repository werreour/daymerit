import { CopyButton } from '../ui/CopyButton.js';
import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const ShortcutEmbedded = styled.div`
  &:lang(ja) {
    word-break: auto-phrase;
  }
  display: grid;
  gap: var(--space-2-5);
`;

export const ShortcutRowEmbedded = styled.div`
  display: grid;
  gap: var(--space-2);
`;

export const EmbeddedLabel = styled.span`
  display: block;
  font-size: var(--text-small);
  color: var(--muted);
`;

export const EmbeddedBar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: var(--space-2);
`;

export const EmbeddedValueBox = styled.div`
  flex: 1 1 220px;
  min-width: 0;
  min-height: var(--control-size);
  display: flex;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--control-line);
  border-radius: var(--radius-button);
  background: var(--panel-bg);
  color: var(--ink);
  font-size: var(--text-small);
  line-height: 1.4;
  box-sizing: border-box;
`;

export const EmbeddedValueMuted = styled.span`
  color: var(--muted);
`;

export const EmbeddedCode = styled.code`
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  overflow-wrap: anywhere;
  user-select: all;
`;

export const EmbeddedActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  flex-shrink: 0;
`;

const embeddedAction = `
  flex-shrink: 0;
  white-space: nowrap;
  cursor: pointer;
  border: 0;
  border-radius: var(--radius-button);
  background: var(--control-bg);
  color: var(--ink);
  font: inherit;
  font-size: var(--text-small);
  font-weight: 550;
  min-height: var(--control-size);
  padding: 10px 14px;
  ${tapTransition}

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--dark-accent-hover, #e1ead9);
    }
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`;

export const EmbeddedActionButton = styled.button`
  ${embeddedAction}
`;
export const TokenCopy = styled(CopyButton)`
  ${embeddedAction}
`;

export const EmbeddedDangerButton = styled(EmbeddedActionButton)`
  border: 1px solid var(--danger-line);
  background: var(--dark-danger-soft, #fbf3f1);
  color: var(--negative);
  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--dark-danger-hover, #f6e6e1);
      border-color: var(--dark-negative, #e3c1b8);
    }
  }
`;

export const EmbeddedHint = styled.p`
  margin: 0;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.45;
`;

export const FieldLabel = styled.span`
  font-size: var(--text-caption);
  font-weight: 550;
  line-height: 1.3;
  color: var(--muted);
`;

export const ActiveMark = styled.span`
  color: var(--positive);
`;

export const NowrapDate = styled.span`
  white-space: nowrap;
`;

export const ActionRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);

  @media ${NARROW_MEDIA} {
    gap: var(--space-1-5);
  }
`;

export const ConfirmBox = styled.div`
  --confirm-padding: 0 14px;
  display: grid;
  gap: var(--space-2-5);
  padding: 12px;
  border: 1px solid var(--warning-line);
  border-radius: var(--radius-input);
  background: var(--danger-bg);

  p {
    margin: 0;
    color: var(--ink);
    font-size: 13.5px;
    line-height: 1.45;
  }
`;

export const EndpointCopy = styled(CopyButton)`
  flex-shrink: 0;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid var(--action-line);
  border-radius: var(--radius-small);
  background: var(--surface);
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 550;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--action-bg);
    }
  }
`;

export const SetupDisclosure = styled.details`
  summary {
    ${cleanSummary}
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-2);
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

export const SetupBody = styled.div`
  display: grid;
  gap: var(--space-3);
  margin-top: 12px;
  font-size: var(--text-small);
  line-height: 1.5;
  color: var(--muted);
`;

export const EndpointRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: 6px;

  code {
    flex: 1 1 200px;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--radius-small);
    background: var(--paper);
    border: 1px solid var(--line);
    color: var(--ink);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: var(--text-caption);
    overflow-wrap: anywhere;
    user-select: all;
  }
`;

export const SetupSteps = styled.ol`
  margin: 0;
  padding-left: 20px;
  display: grid;
  gap: var(--space-1-5);
  color: var(--ink);

  li {
    overflow-wrap: anywhere;
  }
`;
