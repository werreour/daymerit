import { MOBILE_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { slidingSelection } from '../styles/mixins/controls.js';

export const ToggleButton = styled.button`
  &[aria-disabled='true'] {
    cursor: progress;
    opacity: 0.6;
  }
`;

export const error = css`
  display: block;
  margin-top: 8px;
  color: var(--negative);
  font-size: var(--text-small);
  line-height: 1.4;
`;

export const Toggle = styled.div`
  display: flex;
  align-items: center;
  position: relative;

  > .${error} {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    position: absolute;
    top: 100%;
    right: 0;
    width: min(230px, calc(100vw - 46px));
    z-index: 20;
    background: var(--surface);
    border: 1px solid var(--danger-line);
    border-radius: var(--radius-card);
    box-shadow: var(--card-shadow);
    padding: 10px 12px;
    button {
      flex: none;
      font-size: 20px;
    }
  }
  @media (max-width: 520px) {
    &[data-switch='connect'] > .${error} {
      right: -100px;
    }
  }
  @media ${MOBILE_MEDIA} {
    &[data-switch='calendar'] {
      display: none;
    }
  }
`;

export const Settings = styled.fieldset`
  margin: 20px 0 0;
  padding: 0;
  min-width: 0;
  border: none;

  legend {
    font-size: var(--text-label);
    color: var(--muted);
    font-weight: 600;
    padding: 0;
    margin-bottom: 8px;
  }
  > div {
    @supports selector(:has(input:checked)) {
      ${slidingSelection}
    }
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border: 1px solid var(--line);
    background: var(--paper);
    border-radius: 13px;
    padding: 4px;
    gap: var(--space-1);
  }
  label {
    margin: 0;
    position: relative;
    display: grid;
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  label > span {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    text-align: center;
    border-radius: var(--radius-button);
    min-height: var(--control-size);
    padding: 10px 3px;
    font-size: var(--text-small);
    line-height: 1.25;
    gap: 7px;
    color: var(--muted);
    overflow-wrap: anywhere;
    transition: transform 140ms ease;
  }
  @media (prefers-reduced-motion: no-preference) {
    input:enabled:active + span {
      transform: scale(0.97);
    }
  }
  @media (max-width: 450px) {
    label > span {
      flex-direction: column;
      gap: var(--space-1);
    }
  }
  label svg {
    width: 19px;
    height: 19px;
  }
  input:checked + span {
    color: var(--on-lime);
    font-weight: 650;
    @supports not selector(:has(input:checked)) {
      background: var(--lime);
      box-shadow: var(--card-shadow);
    }
  }
  input:focus-visible + span {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  input:disabled {
    cursor: progress;
  }
  @media (hover: hover) {
    input:enabled:not(:checked):hover + span {
      background: var(--soft);
    }
  }
  @media (forced-colors: active) {
    input:checked + span {
      border: 2px solid Highlight;
    }
  }
`;
