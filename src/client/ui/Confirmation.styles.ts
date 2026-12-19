import { styled } from '@linaria/react';
export const DangerConfirmButton = styled.button`
  min-height: var(--control-size);
  padding: var(--confirm-padding, 8px 16px);
  border: 0;
  border-radius: var(--radius-input);
  background: var(--danger-action);
  color: var(--on-danger);
  font-size: var(--text-label);
  font-weight: 600;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--danger-action-hover);
    }
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

export const CancelButton = styled.button`
  min-height: var(--control-size);
  padding: var(--confirm-padding, 8px 16px);
  border: 1px solid var(--dark-line, #dce3da);
  border-radius: var(--radius-input);
  background: var(--surface);
  color: var(--ink);
  font-size: var(--text-label);
  font-weight: 500;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--paper);
    }
  }
`;
