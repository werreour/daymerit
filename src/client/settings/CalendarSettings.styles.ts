import { css } from '@linaria/core';
import { tapTransition } from '../styles/mixins/controls.js';

export const form = css`
  margin-top: 12px;
`;

export const preview = css`
  display: grid;
  padding: 22px 18px;
  text-align: center;
  background: var(--accent-soft);
  color: var(--positive);
  font-weight: 500;
  font-size: 14px;
  border-radius: 16px;
  gap: 5px;
  overflow-wrap: anywhere;
  strong {
    color: var(--ink);
    font-size: clamp(20px, 5.5vw, 25px);
    line-height: 1.3;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
`;

export const fields = css`
  min-width: 0;
  padding: 0;
  margin: 16px 0 0;
  background: var(--surface);
  border-radius: 15px;
  border: none;

  > label {
    padding: 0 16px;
  }
  > * + *::before {
    content: '';
    position: absolute;
    inset: 0 16px auto;
    height: 1px;
    background: var(--line);
  }
  &:focus-visible {
    outline-offset: -2px;
  }
`;

export const preset = css`
  && {
    width: 100%;
    padding: 12px 2px;
    border-radius: 0;
    text-align: left;
    background: transparent;
    color: var(--positive);
    font-size: 14px;
    font-weight: 550;
    ${tapTransition}
  }
  &:disabled {
    visibility: hidden;
  }
  small {
    display: block;
    margin-top: 3px;
    font-size: 13px;
    font-weight: 450;
    line-height: 1.4;
    color: var(--muted);
    overflow-wrap: anywhere;
  }
`;

export const actions = css`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 14px 0 2px;
  transition: opacity 150ms ease;
  &[data-visible='false'] {
    visibility: hidden;
    opacity: 0;
  }
  gap: 8px;
  && button {
    overflow-wrap: anywhere;
    font-size: 14px;
    font-weight: 550;
    ${tapTransition}
  }
  && button:first-child {
    background: var(--surface);
  }
  && button[type='submit'] {
    background: var(--lime);
    color: var(--on-lime);
  }
`;
