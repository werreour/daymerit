import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';

export const RemoveEmailButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--control-size);
  padding: 0 12px;
  border: 1px solid var(--warning-line);
  border-radius: var(--radius-input);
  background: var(--danger-bg);
  color: var(--dark-negative, #9e3f2b);
  font-size: var(--text-label);
  font-weight: 500;
  line-height: 1.2;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--dark-danger-hover, #faeae6);
      border-color: var(--dark-negative, #e3bfb6);
    }
  }

  &:disabled {
    border-color: var(--line);
    background: var(--paper);
    color: var(--muted);
    opacity: 0.7;
    cursor: not-allowed;
  }

  @media ${NARROW_MEDIA} {
    padding: 0 10px;
    font-size: 13.5px;
  }
`;

export const RemoveEmailNote = styled.p`
  margin: 0;
  font-size: var(--text-small);
  line-height: 1.45;
  color: var(--muted);
`;

export const RemoveEmailConfirm = styled.div`
  display: grid;
  gap: var(--space-3);
  padding: 14px;
  border: 1px solid var(--warning-line);
  border-radius: var(--radius-input);
  background: var(--danger-bg);
`;

export const RemoveConfirmText = styled.p`
  margin: 0;
  color: var(--ink);
  font-size: var(--text-label);
  line-height: 1.5;
`;

export const RemoveEmailActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
`;
