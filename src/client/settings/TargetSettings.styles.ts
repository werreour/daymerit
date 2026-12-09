import { css } from '@linaria/core';

export const targetForm = css`
  margin-top: 16px;
  label {
    margin-top: 12px;
  }
`;
export const periods = css`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  background: var(--soft);
  border-radius: 12px;
  button {
    min-height: 44px;
    padding: 8px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    font: inherit;
    color: var(--muted);
  }
  button[aria-checked='true'] {
    background: white;
    color: var(--ink);
    box-shadow: 0 1px 4px #20332116;
  }
`;
export const targetInput = css`
  display: flex;
  gap: 8px;
  input {
    flex: 1;
    width: 0;
  }
  button {
    flex-shrink: 0;
  }
`;
export const preview = css`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 16px 0 0;
  text-align: center;
  dt {
    color: var(--muted);
    font-size: 12px;
  }
  dd {
    margin: 4px 0 0;
    font-size: 16px;
    font-variant-numeric: tabular-nums;
  }
`;

export const buttonLabels = css`
  display: grid;
  > span {
    grid-area: 1 / 1;
  }
`;
