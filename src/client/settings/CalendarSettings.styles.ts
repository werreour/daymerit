import { css } from '@linaria/core';

export const zone = css`
  details[open] & {
    display: none;
  }
  color: var(--muted);
  font-size: 14px;
  font-weight: 450;
  overflow-wrap: anywhere;
  text-align: left;
`;

export const fields = css`
  display: grid;
  min-width: 0;
  gap: 12px;
  padding: 0;
  margin: 0;
  border: none;
  > div {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: space-between;
  }
  && button[type='submit'] {
    margin-left: auto;
    background: var(--ink);
    color: var(--base);
  }
  button:disabled {
    opacity: 0.5;
  }
`;
export const choice = css`
  display: grid;
  min-width: 0;
  gap: 6px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
  > div {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  button {
    font-size: 14px;
    overflow-wrap: anywhere;
    transition:
      background-color 160ms ease,
      color 160ms ease,
      box-shadow 160ms ease,
      transform 140ms ease;
  }
`;
