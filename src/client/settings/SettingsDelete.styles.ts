import { styled } from '@linaria/react';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const DangerSection = styled.section`
  padding: 0;
  background: var(--surface);
  border-radius: var(--radius-card);
`;

export const DangerDisclosure = styled.details`
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    width: 100%;
    min-height: 52px;
    padding: 10px 14px;
    border-radius: var(--radius-input);
    background: transparent;
    color: var(--negative);
    font-size: var(--text-body);
    font-weight: 520;
    line-height: 1.2;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover {
        background: var(--danger-hover);
        border-color: var(--dark-negative, #e4c1b8);
      }
    }

    .${icon}:first-child {
      width: 20px;
      flex: none;
    }
    .${icon}:last-child {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      transition: transform 160ms ease;
    }
  }

  &[open] summary {
    background: var(--danger-hover);
    border-color: var(--dark-negative, #e0bbb1);

    .${icon}:last-child {
      transform: rotate(180deg);
    }
  }
`;

export const DangerTitle = styled.h3`
  flex: 1;
  margin: 0;
  font-size: inherit;
  font-weight: inherit;
  line-height: inherit;
`;

export const DangerWarning = styled.p`
  margin: 0;
  color: var(--muted);
  font-size: 13.5px;
  line-height: 1.5;
`;

export const DeleteAccountForm = styled.form`
  display: grid;
  gap: var(--space-3);
  margin-top: 10px;
  padding: 14px;
  border: 1px solid var(--danger-line);
  border-radius: var(--radius-input);
  background: var(--danger-bg);

  label {
    margin: 0;
    color: var(--ink);
    line-height: 1.5;
  }

  input {
    border-color: var(--dark-negative, #e5cec8);
    min-height: var(--control-size);
  }

  strong {
    font-weight: 650;
    color: var(--dark-negative, #8f3926);
    user-select: all;
  }
`;

export const DangerButton = styled.button`
  width: 100%;
  min-height: 46px;
  background: var(--danger-action);
  color: var(--on-danger);
  font-weight: 600;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--danger-action-hover);
    }
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;
