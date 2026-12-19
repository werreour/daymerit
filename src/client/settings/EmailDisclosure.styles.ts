import { NARROW_MEDIA } from '../../browser/styles/breakpoints.js';
import { styled } from '@linaria/react';
import { css } from '@linaria/core';
import { cleanSummary, tapTransition } from '../styles/mixins/controls.js';
import { icon } from '../ui/controls.styles.js';

export const SettingsEmailLink = styled.details`
  flex: 0 0 auto;
  max-width: 100%;

  &[open] {
    flex: 1 0 100%;
  }

  summary {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1-5);
    width: fit-content;
    max-width: 100%;
    min-height: var(--control-size);
    padding: 0 12px;
    border: 1px solid var(--field-line);
    border-radius: var(--radius-input);
    background: var(--row-bg);
    color: var(--ink);
    font-size: var(--text-label);
    font-weight: 500;
    line-height: 1.2;
    ${cleanSummary}
    ${tapTransition}

    @media (hover: hover) {
      &:hover:not([aria-disabled='true']) {
        background: var(--control-bg);
        border-color: var(--dark-border, #c8d6c1);
      }
    }

    &[aria-disabled='true'] {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .${icon} {
      width: 13px;
      height: 13px;
      flex-shrink: 0;
      color: var(--muted);
      transition: transform 160ms ease;
    }

    @media ${NARROW_MEDIA} {
      gap: 5px;
      padding: 0 10px;
      font-size: 13.5px;
    }
  }

  &[open] summary {
    background: var(--control-bg);
    border-color: var(--dark-border, #b7c9ae);

    .${icon} {
      transform: rotate(180deg);
    }
  }
`;

export const AddEmailForm = styled.form`
  display: grid;
  gap: var(--space-2-5);
  margin-top: 10px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-input);
  background: var(--paper);

  label {
    margin: 0;
    font-size: var(--text-small);
    font-weight: 500;
    color: var(--muted);
  }

  input {
    border-color: var(--dark-border, #d8e1d5);
    min-height: var(--control-size);
  }

  button {
    width: 100%;
    min-height: var(--control-size);
    margin-top: 2px;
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

export const emptyEmail = css`
  padding: 0;
  > p:not([hidden]) {
    margin: 12px;
  }
`;

export const EmailDisclosure = styled.details`
  flex: 1 1 100%;
  min-width: 0;
  > summary {
    display: flex;
    align-items: center;
    min-height: 52px;
    padding: 8px 14px;
    border-radius: 14px 14px 0 0;
    gap: var(--space-3);
    font-size: var(--text-body);
    font-weight: 520;
    ${cleanSummary}
    ${tapTransition}
    .${icon}:first-child {
      flex: none;
      color: var(--positive);
      width: 20px;
      height: 21px;
    }
    .${icon}:last-child {
      flex: none;
      width: 15px;
      height: 15px;
      margin-left: auto;
      color: var(--muted);
      transition: transform 160ms ease;
    }
    @media (hover: hover) {
      &:hover {
        background: var(--soft);
      }
    }
  }
  &[open] > summary .${icon}:last-child {
    transform: rotate(180deg);
  }
  > form {
    margin: 0;
    border: none;
  }
`;
