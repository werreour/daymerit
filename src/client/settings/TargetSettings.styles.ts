import { styled } from '@linaria/react';
import { slidingSelection } from '../styles/mixins/controls.js';

export const TargetPanel = styled.div`
  display: grid;
  gap: var(--space-3);
  background: var(--surface);
  margin-top: 20px;
  border-radius: var(--radius-panel);
  padding: 18px;
  min-width: 0;
`;

export const TargetNote = styled.p`
  margin: 0;
  color: var(--muted);
  font-size: 13.5px;
  line-height: 1.5;
`;

export const TargetFields = styled.form`
  margin-top: 0;

  label {
    margin: 12px 0 6px;
    font-size: var(--text-small);
    font-weight: 500;
  }
`;

export const Periods = styled.div`
  @supports selector(:has(input:checked)) {
    ${slidingSelection}
  }
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-1);
  padding: 4px;
  background: var(--soft);
  border-radius: var(--radius-card);

  & button {
    min-height: var(--control-size);
    min-width: 0;
    padding: 8px 3px;
    overflow-wrap: anywhere;
    border: 0;
    border-radius: var(--radius-button);
    background: transparent;
    font: inherit;
    color: var(--muted);
  }

  & button[aria-pressed='true'] {
    color: var(--on-lime);
    font-weight: 600;
    @supports not selector(:has(input:checked)) {
      background: var(--lime);
    }
    @media (forced-colors: active) {
      outline: 2px solid Highlight;
    }
  }
`;

export const TargetInput = styled.div`
  display: flex;
  gap: var(--space-2);

  input {
    flex: 1;
    width: 0;
    min-height: var(--control-size);
    border-color: var(--dark-border, #d8e1d5);
  }

  button {
    flex-shrink: 0;
    border: 1px solid var(--action-line);
    background: var(--action-bg);
    font-size: var(--text-label);
    font-weight: 550;

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: var(--accent-hover);
      }
    }
  }
`;

export const Preview = styled.dl`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
  margin: 14px 0 0;
  text-align: center;

  dt {
    color: var(--muted);
    font-size: var(--text-caption);
  }

  dd {
    margin: 4px 0 0;
    font-size: var(--text-body);
    font-variant-numeric: tabular-nums;
  }
`;

export const ButtonLabels = styled.span`
  display: grid;

  > span {
    grid-area: 1 / 1;
  }
`;
